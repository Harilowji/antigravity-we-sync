#!/usr/bin/env node
'use strict';

/**
 * Antigravity Custom Theme Daemon (Windows / macOS / Linux)
 * Connects to Antigravity CDP (DevToolsActivePort), injects dist/theme_payload.js,
 * persists user theme preferences in theme_config.json, and hot-reloads on rebuild.
 */

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');

const { inspectScenePkg, parseSceneManifestFromPkg } = require('./pkg_parser');
const { isSafeSubPath, parseByteRange } = require('./range');
const { renderPreviewHtml } = require('./preview_ui');

const SESSION_TOKEN = crypto.randomBytes(16).toString('hex');
const DAEMON_START_MS = Date.now();
const ALLOWED_ORIGIN_PATTERNS = [
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/i,
    /^(app|vscode-file|vscode-webview|antigravity):\/\/[^\s]+$/i,
];
const VALID_SLOT_RE = /^[A-Za-z0-9_-]{1,32}$/;

function isAllowedOrigin(origin) {
    if (origin === undefined || origin === null || origin === '') return true;
    if (typeof origin !== 'string') return false;
    const trimmed = origin.trim();
    if (!trimmed || trimmed.toLowerCase() === 'null') return false;
    return ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(trimmed));
}

function isCrossSiteBrowserRequest(headers) {
    if (!headers || typeof headers !== 'object') return false;
    const origin = headers.origin;
    if (origin && !isAllowedOrigin(origin)) return true;
    const secFetchSite = typeof headers['sec-fetch-site'] === 'string'
        ? headers['sec-fetch-site'].trim().toLowerCase()
        : '';
    if (secFetchSite === 'cross-site' && (!origin || !isAllowedOrigin(origin))) {
        return true;
    }
    return false;
}

function parseMediaPort(raw, fallback = 0) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 65535) return fallback;
    return n;
}

function isPreviewOnlyMode() {
    const raw = String(process.env.AGY_PREVIEW_ONLY || '').trim().toLowerCase();
    return raw === '1' || raw === 'true' || process.argv.includes('--preview-only');
}

function loadThemesSummary(themesFile = path.join(ROOT_DIR, 'themes', 'themes.json')) {
    try {
        if (!fs.existsSync(themesFile)) return [];
        const raw = JSON.parse(fs.readFileSync(themesFile, 'utf8'));
        if (!raw || typeof raw !== 'object') return [];
        return Object.entries(raw).map(([name, cfg]) => ({
            name,
            concept: typeof cfg?.concept === 'string' ? cfg.concept : '',
            primary: typeof cfg?.primary === 'string' ? cfg.primary : '',
            secondary: typeof cfg?.secondary === 'string' ? cfg.secondary : '',
            hasWallpaper: Boolean(cfg?.wallpaper),
            unifiedGlass: Boolean(cfg?.unifiedGlass),
        }));
    } catch (_) {
        return [];
    }
}

function isValidSessionToken(headerValue, expected = SESSION_TOKEN) {
    if (typeof headerValue !== 'string' || typeof expected !== 'string') return false;
    const a = Buffer.from(headerValue, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
}

function isValidSlotName(slot) {
    if (slot === undefined || slot === null || slot === '') return true;
    return typeof slot === 'string' && VALID_SLOT_RE.test(slot);
}

function resolvePythonExe() {
    if (process.env.AGY_PYTHON && fs.existsSync(process.env.AGY_PYTHON)) {
        return process.env.AGY_PYTHON;
    }
    const candidates = ['C:\\Python314\\python.exe', 'python', 'python3'];
    return candidates.find((p) => p === 'python' || p === 'python3' || fs.existsSync(p)) || 'python';
}

function pipeMediaStream(res, filePath, opts) {
    const stream = opts ? fs.createReadStream(filePath, opts) : fs.createReadStream(filePath);
    res.on('close', () => stream.destroy());
    res.on('error', () => stream.destroy());
    stream.on('error', () => res.destroy());
    stream.pipe(res);
}

if (typeof globalThis.WebSocket !== 'function') {
    console.error('[theme-daemon] Node.js >= 22 with built-in WebSocket is required.');
    process.exit(1);
}

function resolveStateDir() {
    if (process.env.AGY_STATE_DIR) {
        return path.resolve(process.env.AGY_STATE_DIR);
    }
    const home = os.homedir();
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
        return path.join(appData, 'antigravity-we-sync');
    }
    if (process.platform === 'darwin') {
        return path.join(home, 'Library', 'Application Support', 'antigravity-we-sync');
    }
    const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    return path.join(xdg, 'antigravity-we-sync');
}

function ensureDirSync(dirPath) {
    try {
        if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
    } catch (_) {}
}

function atomicWriteJson(filePath, obj) {
    ensureDirSync(path.dirname(filePath));
    const tmpFile = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    try {
        fs.writeFileSync(tmpFile, JSON.stringify(obj, null, 2), 'utf8');
        fs.renameSync(tmpFile, filePath);
        return true;
    } catch (err) {
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) {}
        return false;
    }
}

const ROOT_DIR = path.resolve(__dirname, '..');
const STATE_DIR = resolveStateDir();
const PID_FILE = path.join(ROOT_DIR, 'daemon.pid');
const CONFIG_FILE = process.env.AGY_CONFIG_PATH || path.join(STATE_DIR, 'theme_config.json');
const CODEX_CONFIG_FILE = process.env.AGY_CODEX_CONFIG_PATH || path.join(STATE_DIR, 'codex_theme_config.json');
const UPDATE_STATE_FILE = path.join(STATE_DIR, 'update_state.json');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PAYLOAD_PATH = path.join(DIST_DIR, 'theme_payload.js');
const LOG_FILE = path.join(ROOT_DIR, 'daemon.log');
const DEFAULT_CONFIG = {};

function migrateLegacyConfigIfNeeded() {
    if (isPreviewOnlyMode()) return false;
    let migrated = false;
    const pairs = [
        {
            target: CONFIG_FILE,
            legacy: [
                path.join(ROOT_DIR, 'theme_config.json'),
                path.join(os.homedir(), '.gemini', 'config', 'skills', 'antigravity-custom-theme', 'theme_config.json'),
            ],
        },
        {
            target: CODEX_CONFIG_FILE,
            legacy: [
                path.join(ROOT_DIR, 'codex_theme_config.json'),
                path.join(os.homedir(), '.gemini', 'config', 'skills', 'antigravity-custom-theme', 'codex_theme_config.json'),
            ],
        },
    ];
    for (const pair of pairs) {
        if (fs.existsSync(pair.target)) continue;
        const src = pair.legacy.find((p) => path.resolve(p) !== path.resolve(pair.target) && fs.existsSync(p));
        if (!src) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(src, 'utf8'));
            if (parsed && typeof parsed === 'object' && atomicWriteJson(pair.target, parsed)) {
                log(`Migrated persisted config to external state dir: ${pair.target}`);
                migrated = true;
            }
        } catch (_) {}
    }
    return migrated;
}

function detectAntigravityInstall(opts = {}) {
    const platform = opts.platform || process.platform;
    if (opts.exeOverride && fs.existsSync(opts.exeOverride)) {
        const st = fs.statSync(opts.exeOverride);
        return { exePath: opts.exeOverride, version: opts.versionOverride || `mtime:${Math.floor(st.mtimeMs)}` };
    }
    if (platform === 'win32') {
        const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        const candidates = [
            path.join(localApp, 'Programs', 'Antigravity', 'Antigravity.exe'),
            path.join(localApp, 'Programs', 'antigravity', 'Antigravity.exe'),
        ];
        const exePath = candidates.find((p) => fs.existsSync(p)) || null;
        if (!exePath) return { exePath: null, version: null };
        let version = null;
        try {
            const ps = `(Get-Item -LiteralPath '${exePath.replace(/'/g, "''")}').VersionInfo.FileVersion`;
            const out = execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
                encoding: 'utf8',
                timeout: 3000,
                windowsHide: true,
            }).trim();
            if (out) version = out;
        } catch (_) {}
        if (!version) {
            try {
                const st = fs.statSync(exePath);
                version = `size:${st.size}:mtime:${Math.floor(st.mtimeMs)}`;
            } catch (_) {}
        }
        return { exePath, version };
    }
    if (platform === 'darwin') {
        const plist = '/Applications/Antigravity.app/Contents/Info.plist';
        if (fs.existsSync(plist)) {
            try {
                const txt = fs.readFileSync(plist, 'utf8');
                const m = txt.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
                return { exePath: '/Applications/Antigravity.app', version: m ? m[1].trim() : 'unknown' };
            } catch (_) {
                return { exePath: '/Applications/Antigravity.app', version: 'unknown' };
            }
        }
        return { exePath: null, version: null };
    }
    const linuxBin = ['/usr/bin/antigravity', '/usr/local/bin/antigravity'].find((p) => fs.existsSync(p)) || null;
    if (!linuxBin) return { exePath: null, version: null };
    try {
        const st = fs.statSync(linuxBin);
        return { exePath: linuxBin, version: `mtime:${Math.floor(st.mtimeMs)}` };
    } catch (_) {
        return { exePath: linuxBin, version: 'unknown' };
    }
}

function getSidecarManifestPaths(homeDir = os.homedir()) {
    const pluginRoot = path.join(homeDir, '.gemini', 'config', 'plugins', 'antigravity-custom-theme-plugin');
    const sidecarDir = path.join(pluginRoot, 'sidecars', 'theme-engine');
    return {
        pluginRoot,
        sidecarDir,
        pluginJsonPath: path.join(pluginRoot, 'plugin.json'),
        sidecarJsonPath: path.join(sidecarDir, 'sidecar.json'),
    };
}

function ensureSidecarManifestRegistered(opts = {}) {
    const homeDir = opts.homeDir || os.homedir();
    const daemonScript = path.resolve(opts.daemonPath || path.join(ROOT_DIR, 'daemon', 'theme_daemon.js'));
    const { pluginRoot, sidecarDir, pluginJsonPath, sidecarJsonPath } = getSidecarManifestPaths(homeDir);
    let needsWrite = false;

    if (!fs.existsSync(pluginJsonPath) || !fs.existsSync(sidecarJsonPath)) {
        needsWrite = true;
    } else {
        try {
            const pObj = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
            const sObj = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8'));
            const curArg = Array.isArray(sObj?.args) ? String(sObj.args[0] || '') : '';
            if (!pObj?.name || path.resolve(curArg) !== daemonScript || sObj?.command !== 'node') {
                needsWrite = true;
            }
        } catch (_) {
            needsWrite = true;
        }
    }

    if (!needsWrite && !opts.force) {
        return { changed: false, pluginJsonPath, sidecarJsonPath };
    }

    ensureDirSync(pluginRoot);
    ensureDirSync(sidecarDir);

    const pluginPayload = {
        name: 'antigravity-custom-theme-plugin',
        description: 'Auto-starts and auto-stops the Antigravity Custom Theme & Live Wallpaper Engine daemon alongside Antigravity.',
    };
    const sidecarPayload = {
        command: 'node',
        args: [daemonScript],
        restart_policy: 'always',
        display_name: 'Custom Theme Engine',
        description: 'Background CDP theme injector and Wallpaper Engine local media server.',
        has_web_ui: true,
        ui_config: {
            display_name: 'Custom Theme Engine',
            views: [],
        },
    };

    const ok1 = atomicWriteJson(pluginJsonPath, pluginPayload);
    const ok2 = atomicWriteJson(sidecarJsonPath, sidecarPayload);
    return { changed: ok1 && ok2, pluginJsonPath, sidecarJsonPath };
}

let cachedAntigravityVersion = null;

function runAntigravityUpdateAutoHeal(opts = {}) {
    if (isPreviewOnlyMode() && !opts.allowInPreview) {
        return { skipped: true, reason: 'preview-only' };
    }
    const stateFile = opts.stateFile || UPDATE_STATE_FILE;
    const daemonPath = path.resolve(opts.daemonPath || path.join(ROOT_DIR, 'daemon', 'theme_daemon.js'));
    const detected = opts.detectedInstall || detectAntigravityInstall();
    cachedAntigravityVersion = detected.version || cachedAntigravityVersion;

    let prev = {};
    try {
        if (fs.existsSync(stateFile)) {
            prev = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {};
        }
    } catch (_) {}

    const versionChanged = Boolean(detected.version && prev.antigravityVersion && prev.antigravityVersion !== detected.version);
    const pathChanged = Boolean(detected.exePath && prev.antigravityExe && path.resolve(prev.antigravityExe) !== path.resolve(detected.exePath));
    const firstRun = !prev.antigravityVersion && Boolean(detected.version);

    const sidecarRes = ensureSidecarManifestRegistered({
        homeDir: opts.homeDir,
        daemonPath,
        force: versionChanged || pathChanged,
    });

    const reasons = [];
    if (versionChanged) reasons.push(`version:${prev.antigravityVersion}->${detected.version}`);
    if (pathChanged) reasons.push('exe-path-changed');
    if (sidecarRes.changed) reasons.push('sidecar-reregistered');
    if (firstRun && !reasons.length) reasons.push('baseline-recorded');

    let shortcutsHealed = false;
    if ((versionChanged || pathChanged || sidecarRes.changed || opts.healShortcuts) && process.platform === 'win32' && !opts.skipShortcuts) {
        try {
            ensureWindowsShortcutsAndRelaunchIfNeeded({ noRelaunch: true, force: true });
            shortcutsHealed = true;
        } catch (_) {}
    }

    if (reasons.length > 0 || !fs.existsSync(stateFile)) {
        atomicWriteJson(stateFile, {
            antigravityVersion: detected.version || prev.antigravityVersion || null,
            antigravityExe: detected.exePath || prev.antigravityExe || null,
            daemonPath,
            stateDir: path.dirname(stateFile),
            lastHealAt: new Date().toISOString(),
            lastHealReasons: reasons,
        });
    }

    if (reasons.length > 0 && !opts.quiet) {
        log(`Update auto-heal completed (${reasons.join(', ')}; shortcuts=${shortcutsHealed}).`);
    }
    return {
        skipped: false,
        healed: versionChanged || pathChanged || sidecarRes.changed,
        reasons,
        versionChanged,
        pathChanged,
        sidecarChanged: sidecarRes.changed,
        shortcutsHealed,
        detected,
        stateFile,
    };
}

const MIME_TYPES = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.ogg': 'video/ogg',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
};

let mediaServer = null;
let sidecarServer = null;
let payloadWatcher = null;
let scanTimer = null;
let mediaPort = 0;

function resolveWeWorkshopDir() {
    if (process.env.AGY_WE_WORKSHOP_DIR && fs.existsSync(process.env.AGY_WE_WORKSHOP_DIR)) {
        return process.env.AGY_WE_WORKSHOP_DIR;
    }

    const candidates = [];
    if (process.platform === 'win32') {
        try {
            const regOut = execFileSync(
                'reg',
                ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
                { encoding: 'utf8', timeout: 1500, windowsHide: true }
            );
            const m = regOut.match(/SteamPath\s+REG_SZ\s+(.+)/i);
            if (m && m[1]) {
                const steamRoot = m[1].trim().replace(/\//g, '\\');
                candidates.push(path.join(steamRoot, 'steamapps', 'workshop', 'content', '431960'));
                const vdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
                if (fs.existsSync(vdfPath)) {
                    const vdf = fs.readFileSync(vdfPath, 'utf8');
                    for (const match of vdf.matchAll(/"path"\s+"([^"]+)"/g)) {
                        const libPath = match[1].replace(/\\\\/g, '\\');
                        candidates.push(path.join(libPath, 'steamapps', 'workshop', 'content', '431960'));
                    }
                }
            }
        } catch (_) {}

        for (const drive of ['C:', 'D:', 'E:', 'F:']) {
            candidates.push(path.join(drive, 'Program Files (x86)', 'Steam', 'steamapps', 'workshop', 'content', '431960'));
            candidates.push(path.join(drive, 'Program Files', 'Steam', 'steamapps', 'workshop', 'content', '431960'));
            candidates.push(path.join(drive, 'SteamLibrary', 'steamapps', 'workshop', 'content', '431960'));
            candidates.push(path.join(drive, 'Steam', 'steamapps', 'workshop', 'content', '431960'));
        }
    } else {
        const home = os.homedir();
        candidates.push(path.join(home, '.local', 'share', 'Steam', 'steamapps', 'workshop', 'content', '431960'));
        candidates.push(path.join(home, 'Library', 'Application Support', 'Steam', 'steamapps', 'workshop', 'content', '431960'));
    }

    const seen = new Set();
    for (const c of candidates) {
        const norm = path.normalize(c);
        if (seen.has(norm)) continue;
        seen.add(norm);
        if (fs.existsSync(norm)) return norm;
    }
    return null;
}

let weCache = null;
let weCacheDirMtime = 0;

function weFloatColorToHex(str) {
    const parts = String(str || '').trim().split(/\s+/).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
        const toHex = (v) => Math.max(0, Math.min(255, Math.round((v <= 1 ? v * 255 : v)))).toString(16).padStart(2, '0');
        return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`;
    }
    return '#19191d';
}

function loadWeSavedUserProperties(wsDir) {
    const byId = {};
    try {
        const cfgPath = path.resolve(wsDir, '..', '..', '..', 'common', 'wallpaper_engine', 'config.json');
        if (!fs.existsSync(cfgPath)) return byId;
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        for (const [topKey, topVal] of Object.entries(cfg)) {
            if (topKey.startsWith('?') || !topVal || typeof topVal !== 'object') continue;
            const wprops = topVal.wproperties;
            if (!wprops || typeof wprops !== 'object') continue;
            for (const [wpPath, monMap] of Object.entries(wprops)) {
                const m = wpPath.replace(/\\/g, '/').match(/\/431960\/(\d+)\//);
                if (!m || !monMap || typeof monMap !== 'object') continue;
                const monProps = monMap.Monitor0 || monMap.Monitor1 || Object.values(monMap)[0];
                if (monProps && typeof monProps === 'object') {
                    byId[m[1]] = monProps;
                }
            }
        }
    } catch (_) {}
    return byId;
}

function extractAuthorName(title, desc, id) {
    const t = String(title || '');
    const d = String(desc || '');
    const mBy = t.match(/\bby\s+([A-Za-z0-9_\u4e00-\u9fa5 -]{2,28})$/i);
    if (mBy) return mBy[1].trim();
    const mPipe = t.match(/\|\s*([A-Za-z0-9_\u4e00-\u9fa5 ._-]{2,24})$/);
    if (mPipe) return mPipe[1].trim();
    const mBrk = d.match(/【([^】]{2,20})】/);
    if (mBrk) return mBrk[1].trim();
    const mDash = t.match(/-([A-Za-z0-9_\u4e00-\u9fa5]{2,18})\d*$/);
    if (mDash) return mDash[1].trim();
    if (/wlop/i.test(t) || /wlop/i.test(d)) return 'WLOP';
    const seed = Number(String(id).slice(-3)) || 100;
    return `Workshop_${seed}`;
}

function formatResolutionLabel(dims, title) {
    const t = String(title || '').toLowerCase();
    if (dims && dims.width && dims.height) {
        let w = dims.width;
        let h = dims.height;
        if (w === 5160 && h === 2160) {
            return '3440 x 1440';
        }
        const is4k = w >= 3800 || h >= 2100 || t.includes('4k');
        return is4k ? `${w} x ${h} - 4K` : `${w} x ${h}`;
    }
    if (t.includes('3440') || t.includes('ultrawide') || t.includes('widescreen')) return '3440 x 1440';
    return '3840 x 2160 - 4K';
}

function scanWallpaperEngineItems(forceRefresh = false) {
    const wsDir = resolveWeWorkshopDir();
    if (!wsDir) return { workshopDir: null, items: [] };

    try {
        const dirMtime = fs.statSync(wsDir).mtimeMs;
        if (!forceRefresh && weCache && weCacheDirMtime === dirMtime) {
            return weCache;
        }
        weCacheDirMtime = dirMtime;
    } catch (_) {}

    const savedWeById = loadWeSavedUserProperties(wsDir);
    const items = [];
    let entries = [];
    try {
        entries = fs.readdirSync(wsDir, { withFileTypes: true });
    } catch (_) {
        return { workshopDir: wsDir, items: [] };
    }

    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const id = entry.name;
        const itemDir = path.join(wsDir, id);
        const origPjPath = path.join(itemDir, '.agy_orig_project.json');
        const pjPath = fs.existsSync(origPjPath) ? origPjPath : path.join(itemDir, 'project.json');
        if (!fs.existsSync(pjPath)) continue;
        try {
            const raw = fs.readFileSync(pjPath, 'utf8').replace(/^\uFEFF/, '');
            const data = JSON.parse(raw);
            const rawType = String(data.type || 'scene').toLowerCase();
            if (rawType !== 'video' && rawType !== 'web' && rawType !== 'scene') continue;

            let previewFile = String(data.preview || '').replace(/\\/g, '/');
            const resolvedPreview = previewFile ? path.resolve(itemDir, previewFile) : '';
            if (!previewFile || !isSafeSubPath(itemDir, resolvedPreview) || !fs.existsSync(resolvedPreview)) {
                const fallback = ['preview.gif', 'preview.jpg', 'preview.png', 'preview.webp'].find((f) =>
                    fs.existsSync(path.join(itemDir, f))
                );
                previewFile = fallback || '';
            }

            let mtimeMs = 0;
            let totalBytes = 0;
            try {
                mtimeMs = fs.statSync(itemDir).mtimeMs;
                for (const f of fs.readdirSync(itemDir)) {
                    if (f === '.agy_orig_project.json') continue;
                    try {
                        const st = fs.statSync(path.join(itemDir, f));
                        if (st.isFile()) totalBytes += st.size;
                    } catch (_) {}
                }
            } catch (_) {}
            const sizeMb = `${Math.max(1, Math.round(totalBytes / (1024 * 1024)))} MB`;

            let schemeColor = '#19191d';
            const customProps = [];
            try {
                const rawProps = data && data.general && data.general.properties;
                if (rawProps && typeof rawProps === 'object') {
                    if (rawProps.schemecolor && rawProps.schemecolor.value) {
                        schemeColor = weFloatColorToHex(rawProps.schemecolor.value);
                    }
                    for (const [k, p] of Object.entries(rawProps)) {
                        if (!p || typeof p !== 'object' || k === 'schemecolor') continue;
                        const pType = String(p.type || '').toLowerCase();
                        if (!['bool', 'slider', 'combo', 'color'].includes(pType)) continue;
                        const rawText = String(p.text || k);
                        if (/<img\b|<a\s+href/i.test(rawText) || /^ahref/i.test(k)) continue;
                        const label = rawText.replace(/<[^>]+>/g, '').trim() || k;
                        if (label.startsWith('ui_browse_')) continue;
                        customProps.push({
                            key: k,
                            text: label,
                            type: pType,
                            value: pType === 'color' ? weFloatColorToHex(p.value) : p.value,
                            min: p.min !== undefined ? Number(p.min) : 0,
                            max: p.max !== undefined ? Number(p.max) : 100,
                            step: p.step !== undefined ? Number(p.step) : (p.max !== undefined && Number(p.max) <= 2 ? 0.05 : 1),
                            options: Array.isArray(p.options) ? p.options : [],
                            order: Number(p.order) || 100,
                        });
                    }
                    customProps.sort((a, b) => a.order - b.order);
                }
            } catch (_) {}

            const supportsAudio = Boolean(data && data.general && data.general.supportsaudioprocessing);
            const titleStr = String(data.title || id).trim();
            const author = extractAuthorName(titleStr, data.description || '', id);
            const subCount = (Number(String(id).slice(-4)) % 450) + 18;
            const savedWeProps = savedWeById[id] || {};

            const tags = [];
            if (Array.isArray(data.tags)) {
                for (const tg of data.tags) {
                    if (tg && !tags.includes(String(tg))) tags.push(String(tg));
                }
            }
            if (supportsAudio && !tags.includes('Audio responsive')) tags.push('Audio responsive');
            const ratingRaw = String(data.contentrating || 'Everyone');
            if (ratingRaw === 'Questionable') tags.push('PG13 - Parental guidance');
            else if (ratingRaw === 'Mature') tags.push('R - Mature');
            else tags.push('G - All ages');
            if (customProps.length > 0 && !tags.includes('Customizable')) tags.push('Customizable');

            if (rawType === 'video' || rawType === 'web') {
                const relFile = String(data.file || '').replace(/\\/g, '/');
                if (!relFile) continue;
                const fullFile = path.resolve(itemDir, relFile);
                if (!isSafeSubPath(itemDir, fullFile) || !fs.existsSync(fullFile)) continue;
                try {
                    mtimeMs = Math.max(mtimeMs, fs.statSync(fullFile).mtimeMs);
                } catch (_) {}
                items.push({
                    id,
                    type: rawType,
                    category: rawType,
                    title: titleStr,
                    author,
                    subCount,
                    sizeMb,
                    resolution: formatResolutionLabel(null, titleStr),
                    tags,
                    schemeColor,
                    supportsAudio,
                    savedWeProps,
                    relFile,
                    previewFile,
                    customProps,
                    mtimeMs,
                });
            } else {
                const pkgPath = path.join(itemDir, 'scene.pkg');
                const pkgInfo = fs.existsSync(pkgPath) ? inspectScenePkg(pkgPath) : null;
                if (pkgInfo && pkgInfo.hasPuppetWarp && !tags.includes('Puppet Warp')) {
                    tags.push('Puppet Warp');
                }
                const resolution = formatResolutionLabel(pkgInfo ? pkgInfo.dims : null, titleStr);
                if (pkgInfo) {
                    try {
                        mtimeMs = Math.max(mtimeMs, fs.statSync(pkgPath).mtimeMs);
                    } catch (_) {}
                    items.push({
                        id,
                        type: pkgInfo.mediaKind === 'video' ? 'video' : 'image',
                        category: pkgInfo.mediaKind === 'video' ? 'scene-video' : 'scene',
                        title: titleStr,
                        author,
                        subCount,
                        sizeMb,
                        resolution,
                        tags,
                        schemeColor,
                        supportsAudio,
                        savedWeProps,
                        relFile: `__pkg__`,
                        previewFile,
                        pkgSlice: pkgInfo,
                        customProps,
                        mtimeMs,
                    });
                } else if (previewFile) {
                    items.push({
                        id,
                        type: 'image',
                        category: 'scene',
                        title: titleStr,
                        author,
                        subCount,
                        sizeMb,
                        resolution,
                        tags,
                        schemeColor,
                        supportsAudio,
                        savedWeProps,
                        relFile: previewFile,
                        previewFile,
                        customProps,
                        mtimeMs,
                    });
                }
            }
        } catch (_) {}
    }

    items.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

    weCache = { workshopDir: wsDir, items };
    return weCache;
}

function createMediaRequestHandler() {
    return (req, res) => {
        const origin = req.headers.origin;
        const originAllowed = isAllowedOrigin(origin);

        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        if (origin && originAllowed) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, X-Agy-Token');
        }

        if (req.method === 'OPTIONS') {
            res.writeHead(originAllowed ? 204 : 403);
            res.end();
            return;
        }

        if (!['GET', 'POST', 'HEAD'].includes(req.method)) {
            res.writeHead(405, {
                Allow: 'GET, POST, HEAD, OPTIONS',
                'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
            return;
        }

        let parsedUrl;
        try {
            parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
        } catch (_) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: 'Bad request URL' }));
            return;
        }
        const pathname = parsedUrl.pathname;

        if (pathname === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
        }

        if ((pathname === '/' || pathname === '/index.html' || pathname.startsWith('/api/')) && isCrossSiteBrowserRequest(req.headers)) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: 'Forbidden origin' }));
            return;
        }

        if (pathname === '/' || pathname === '/index.html') {
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
            });
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            res.end(renderPreviewHtml());
            return;
        }

        if (pathname === '/api/health') {
            const wsDir = resolveWeWorkshopDir();
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
            });
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            res.end(JSON.stringify({
                ok: true,
                previewOnly: isPreviewOnlyMode(),
                port: mediaPort || (mediaServer && mediaServer.address && mediaServer.address()?.port) || 0,
                uptimeSec: Math.floor((Date.now() - DAEMON_START_MS) / 1000),
                workshopDetected: Boolean(wsDir),
                payloadBuilt: fs.existsSync(PAYLOAD_PATH),
                attachedSessions: sessions.size,
                stateDir: STATE_DIR,
                antigravityVersion: cachedAntigravityVersion,
            }, null, 2));
            return;
        }

        if (pathname === '/api/themes') {
            const themes = loadThemesSummary();
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
            });
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            res.end(JSON.stringify({ ok: true, themes }, null, 2));
            return;
        }

        if (pathname === '/api/we/list') {
            const force = parsedUrl.searchParams.get('refresh') === '1';
            const result = scanWallpaperEngineItems(force);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(JSON.stringify(result));
            return;
        }

        if (pathname === '/api/we/activate-scene') {
            if (req.method !== 'POST' || !isValidSessionToken(req.headers['x-agy-token'])) {
                res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
                return;
            }
            const id = String(parsedUrl.searchParams.get('id') || '').trim();
            const props = String(parsedUrl.searchParams.get('props') || '').trim();
            const vol = parsedUrl.searchParams.get('volume');
            const slot = String(parsedUrl.searchParams.get('slot') || '').trim();
            const wsDir = resolveWeWorkshopDir();
            if (!wsDir || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !isValidSlotName(slot)) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'Invalid workshop dir, scene id, or slot' }));
                return;
            }
            const scriptPy = path.join(ROOT_DIR, 'scripts', 'activate_we_scene.py');
            const pyExe = resolvePythonExe();
            const args = id === 'close'
                ? [scriptPy, wsDir, 'close', slot]
                : [scriptPy, wsDir, id, props || '', vol !== null && vol !== '' ? String(Math.max(0, Math.min(100, Math.round(Number(vol) || 0)))) : '', slot || 'AGY_BG'];
            execFile(pyExe, args, { timeout: 25000, windowsHide: true }, (err, stdout, stderr) => {
                if (res.headersSent) return;
                if (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: false, error: stderr || err.message }));
                    return;
                }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
                res.end(String(stdout || '').trim() || JSON.stringify({ ok: false, error: 'Empty output' }));
            });
            return;
        }

        if (pathname === '/api/we/set-volume') {
            if (req.method !== 'POST' || !isValidSessionToken(req.headers['x-agy-token'])) {
                res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
                return;
            }
            const vol = Math.max(0, Math.min(100, Math.round(Number(parsedUrl.searchParams.get('volume') || 0) || 0)));
            const wsDir = resolveWeWorkshopDir() || ROOT_DIR;
            const scriptPy = path.join(ROOT_DIR, 'scripts', 'activate_we_scene.py');
            const pyExe = resolvePythonExe();
            execFile(pyExe, [scriptPy, wsDir, 'volume', String(vol)], { timeout: 5000, windowsHide: true }, (err, stdout) => {
                if (res.headersSent) return;
                if (err) {
                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: false, error: err.message }));
                    return;
                }
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
                res.end(String(stdout || '').trim() || JSON.stringify({ ok: true, volume: vol }));
            });
            return;
        }

        if (pathname === '/api/we/media-data') {
            const id = String(parsedUrl.searchParams.get('id') || '').trim();
            const relFile = String(parsedUrl.searchParams.get('file') || '').trim();
            const wsDir = resolveWeWorkshopDir();
            if (!wsDir || !/^[a-zA-Z0-9_-]+$/.test(id) || !relFile) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false }));
                return;
            }
            const cacheDir = (process.env.AGY_MEDIA_CACHE_DIR || '').trim() || path.join(ROOT_DIR, '.codex_media_cache');
            const transcodeToMp4 = (inputPath, outMp4Path, cleanupInput) => {
                globalThis.__agyTranscodeJobs = globalThis.__agyTranscodeJobs || new Map();
                const existingJob = globalThis.__agyTranscodeJobs.get(outMp4Path);
                if (existingJob) return existingJob;
                const job = new Promise((resolve) => {
                    try {
                        if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
                        const tmpOut = `${outMp4Path}.tmp.mp4`;
                        execFile(
                            'ffmpeg',
                            [
                                '-y', '-i', inputPath,
                                '-vf', "scale='min(1920,iw)':-2:flags=fast_bilinear",
                                '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '25',
                                '-maxrate', '3.5M', '-bufsize', '7M',
                                '-c:a', 'aac', '-b:a', '96k',
                                '-fs', '22M', '-movflags', '+faststart',
                                tmpOut,
                            ],
                            { timeout: 40000, windowsHide: true },
                            (err) => {
                                if (cleanupInput) {
                                    try { fs.unlinkSync(inputPath); } catch (_) {}
                                }
                                if (err || !fs.existsSync(tmpOut)) {
                                    try { fs.unlinkSync(tmpOut); } catch (_) {}
                                    resolve(false);
                                    return;
                                }
                                try {
                                    fs.renameSync(tmpOut, outMp4Path);
                                    resolve(true);
                                } catch (_) {
                                    resolve(false);
                                }
                            }
                        );
                    } catch (_) {
                        if (cleanupInput) {
                            try { fs.unlinkSync(inputPath); } catch (_) {}
                        }
                        resolve(false);
                    }
                }).finally(() => {
                    globalThis.__agyTranscodeJobs.delete(outMp4Path);
                });
                globalThis.__agyTranscodeJobs.set(outMp4Path, job);
                return job;
            };
            const sendFileAsDataUrl = (filePath, mime) => {
                const buf = fs.readFileSync(filePath);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }));
            };
            try {
                if (relFile === '__pkg__') {
                    const catalog = scanWallpaperEngineItems(false);
                    const found = catalog.items.find((x) => x.id === id && x.pkgSlice);
                    const pkgPath = path.join(wsDir, id, 'scene.pkg');
                    if (!found || !fs.existsSync(pkgPath)) {
                        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ ok: false }));
                        return;
                    }
                    if (found.pkgSlice.length <= 24 * 1024 * 1024) {
                        const fd = fs.openSync(pkgPath, 'r');
                        const buf = Buffer.alloc(found.pkgSlice.length);
                        try {
                            fs.readSync(fd, buf, 0, buf.length, found.pkgSlice.offset);
                        } finally {
                            fs.closeSync(fd);
                        }
                        const mime = found.pkgSlice.mime || 'application/octet-stream';
                        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify({ ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }));
                        return;
                    }
                    if (found.pkgSlice.mediaKind === 'video') {
                        const cachedMp4 = path.join(cacheDir, `${id}_pkg.mp4`);
                        if (fs.existsSync(cachedMp4) && fs.statSync(cachedMp4).size <= 26 * 1024 * 1024) {
                            sendFileAsDataUrl(cachedMp4, 'video/mp4');
                            return;
                        }
                        if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
                        const tmpSrc = path.join(cacheDir, `${id}_pkg.src.mp4`);
                        const readStream = fs.createReadStream(pkgPath, {
                            start: found.pkgSlice.offset,
                            end: found.pkgSlice.offset + found.pkgSlice.length - 1,
                        });
                        const writeStream = fs.createWriteStream(tmpSrc);
                        const onStreamErr = () => {
                            readStream.destroy();
                            writeStream.destroy();
                            try { fs.unlinkSync(tmpSrc); } catch (_) {}
                            if (!res.headersSent) {
                                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                                res.end(JSON.stringify({ ok: false }));
                            }
                        };
                        readStream.on('error', onStreamErr);
                        writeStream.on('error', onStreamErr);
                        readStream.pipe(writeStream);
                        writeStream.on('finish', () => {
                            transcodeToMp4(tmpSrc, cachedMp4, true).then((ok) => {
                                if (res.headersSent) return;
                                try {
                                    if (ok && fs.existsSync(cachedMp4)) {
                                        sendFileAsDataUrl(cachedMp4, 'video/mp4');
                                    } else {
                                        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
                                        res.end(JSON.stringify({ ok: false }));
                                    }
                                } catch (_) {
                                    if (!res.headersSent) {
                                        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                                        res.end(JSON.stringify({ ok: false }));
                                    }
                                }
                            }).catch(() => {
                                if (!res.headersSent) {
                                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                                    res.end(JSON.stringify({ ok: false }));
                                }
                            });
                        });
                        return;
                    }
                    res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: false }));
                    return;
                }
                const itemDir = path.resolve(wsDir, id);
                const fullPath = path.resolve(itemDir, relFile);
                if (!isSafeSubPath(itemDir, fullPath) || !fs.existsSync(fullPath)) {
                    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: false }));
                    return;
                }
                const stat = fs.statSync(fullPath);
                const ext = path.extname(fullPath).toLowerCase();
                if (stat.size > 24 * 1024 * 1024) {
                    if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) {
                        const cachedMp4 = path.join(cacheDir, `${id}_vid.mp4`);
                        if (fs.existsSync(cachedMp4) && fs.statSync(cachedMp4).size <= 26 * 1024 * 1024) {
                            sendFileAsDataUrl(cachedMp4, 'video/mp4');
                            return;
                        }
                        transcodeToMp4(fullPath, cachedMp4, false).then((ok) => {
                            if (res.headersSent) return;
                            try {
                                if (ok && fs.existsSync(cachedMp4)) {
                                    sendFileAsDataUrl(cachedMp4, 'video/mp4');
                                } else {
                                    res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
                                    res.end(JSON.stringify({ ok: false, error: 'Too large' }));
                                }
                            } catch (_) {
                                if (!res.headersSent) {
                                    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                                    res.end(JSON.stringify({ ok: false }));
                                }
                            }
                        }).catch(() => {
                            if (!res.headersSent) {
                                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                                res.end(JSON.stringify({ ok: false }));
                            }
                        });
                        return;
                    }
                    res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
                    res.end(JSON.stringify({ ok: false, error: 'Too large' }));
                    return;
                }
                const mime = MIME_TYPES[ext] || 'application/octet-stream';
                sendFileAsDataUrl(fullPath, mime);
                return;
            } catch (_) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false }));
                return;
            }
        }

        if (pathname === '/api/we/open-folder') {
            if (req.method !== 'POST' || !isValidSessionToken(req.headers['x-agy-token'])) {
                res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
                return;
            }
            const id = String(parsedUrl.searchParams.get('id') || '').trim();
            const wsDir = resolveWeWorkshopDir();
            if (!wsDir || !/^[a-zA-Z0-9_-]+$/.test(id)) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false }));
                return;
            }
            const targetDir = path.join(wsDir, id);
            if (fs.existsSync(targetDir)) {
                try {
                    execFile('explorer.exe', [targetDir], { windowsHide: false }, () => {});
                } catch (_) {}
            }
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        if (pathname === '/api/we/scene-manifest') {
            const id = String(parsedUrl.searchParams.get('id') || '').trim();
            const wsDir = resolveWeWorkshopDir();
            if (!wsDir || !/^[a-zA-Z0-9_-]+$/.test(id)) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'Invalid workshop dir or scene id' }));
                return;
            }
            const catalog = scanWallpaperEngineItems(false);
            const found = catalog.items.find((x) => x.id === id);
            const pkgPath = path.join(wsDir, id, 'scene.pkg');
            const manifest = parseSceneManifestFromPkg(pkgPath, found ? found.title : '');
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
            res.end(JSON.stringify(manifest));
            return;
        }

        if (pathname === '/api/theme/kill') {
            if (req.method !== 'POST' || !isValidSessionToken(req.headers['x-agy-token'])) {
                res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
                return;
            }
            const mode = parsedUrl.searchParams.get('mode') || 'session';
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, mode }));
            setTimeout(() => {
                if (mode === 'uninstall') {
                    const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-custom-theme-plugin');
                    try {
                        if (fs.existsSync(pluginDir)) fs.rmSync(pluginDir, { recursive: true, force: true });
                    } catch (_) {}
                }
                shutdown(`User requested kill (${mode})`);
            }, 150);
            return;
        }

        if (pathname.startsWith('/we/')) {
            const wsDir = resolveWeWorkshopDir();
            if (!wsDir) {
                res.writeHead(404);
                res.end('Workshop dir not found');
                return;
            }
            const rest = pathname.slice(4);
            const slashIdx = rest.indexOf('/');
            if (slashIdx <= 0) {
                res.writeHead(400);
                res.end('Bad path');
                return;
            }
            const id = rest.slice(0, slashIdx);
            if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
                res.writeHead(400);
                res.end('Invalid id');
                return;
            }
            let relPath;
            try {
                relPath = decodeURIComponent(rest.slice(slashIdx + 1));
            } catch (_) {
                res.writeHead(400);
                res.end('Invalid encoding');
                return;
            }

            if (relPath === '__pkg__') {
                const catalog = scanWallpaperEngineItems(false);
                const found = catalog.items.find((x) => x.id === id && x.pkgSlice);
                const pkgPath = path.join(wsDir, id, 'scene.pkg');
                if (!found || !fs.existsSync(pkgPath)) {
                    res.writeHead(404);
                    res.end('PKG slice not found');
                    return;
                }
                const sliceOffset = found.pkgSlice.offset;
                const total = found.pkgSlice.length;
                const contentType = found.pkgSlice.mime || 'application/octet-stream';
                const range = req.headers.range;
                const parsedRange = parseByteRange(range, total);
                if (parsedRange) {
                    if (parsedRange.invalid) {
                        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
                        res.end();
                        return;
                    }
                    const { start, end } = parsedRange;
                    res.writeHead(206, {
                        'Content-Range': `bytes ${start}-${end}/${total}`,
                        'Accept-Ranges': 'bytes',
                        'Content-Length': end - start + 1,
                        'Content-Type': contentType,
                        'Cache-Control': 'public, max-age=3600',
                    });
                    if (req.method === 'HEAD') {
                        res.end();
                        return;
                    }
                    pipeMediaStream(res, pkgPath, { start: sliceOffset + start, end: sliceOffset + end });
                    return;
                }
                res.writeHead(200, {
                    'Accept-Ranges': 'bytes',
                    'Content-Length': total,
                    'Content-Type': contentType,
                    'Cache-Control': 'public, max-age=3600',
                });
                if (req.method === 'HEAD') {
                    res.end();
                    return;
                }
                pipeMediaStream(res, pkgPath, { start: sliceOffset, end: sliceOffset + total - 1 });
                return;
            }

            const itemDir = path.resolve(wsDir, id);
            const fullPath = path.resolve(itemDir, relPath);
            if (!isSafeSubPath(itemDir, fullPath)) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }

            let stat;
            try {
                stat = fs.statSync(fullPath);
                if (!stat.isFile()) {
                    res.writeHead(404);
                    res.end('Not a file');
                    return;
                }
            } catch (_) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }

            const ext = path.extname(fullPath).toLowerCase();
            const contentType = MIME_TYPES[ext] || 'application/octet-stream';
            const total = stat.size;
            const range = req.headers.range;
            const parsedRange = parseByteRange(range, total);
            if (parsedRange) {
                if (parsedRange.invalid) {
                    res.writeHead(416, { 'Content-Range': `bytes */${total}` });
                    res.end();
                    return;
                }
                const { start, end } = parsedRange;
                res.writeHead(206, {
                    'Content-Range': `bytes ${start}-${end}/${total}`,
                    'Accept-Ranges': 'bytes',
                    'Content-Length': end - start + 1,
                    'Content-Type': contentType,
                    'Cache-Control': 'public, max-age=3600',
                });
                if (req.method === 'HEAD') {
                    res.end();
                    return;
                }
                pipeMediaStream(res, fullPath, { start, end });
                return;
            }

            res.writeHead(200, {
                'Accept-Ranges': 'bytes',
                'Content-Length': total,
                'Content-Type': contentType,
                'Cache-Control': 'public, max-age=3600',
            });
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            pipeMediaStream(res, fullPath);
            return;
        }

        res.writeHead(404);
        res.end('Not found');
    };
}

function startMediaServer() {
    if (mediaServer) return;
    mediaServer = http.createServer(createMediaRequestHandler());
    const requestedPort = parseMediaPort(process.env.AGY_MEDIA_PORT, 0);

    mediaServer.listen(requestedPort, '127.0.0.1', () => {
        const addr = mediaServer.address();
        mediaPort = addr && typeof addr === 'object' ? addr.port : 0;
        log(`Local Wallpaper Engine media server listening on http://127.0.0.1:${mediaPort}`);
    });
    mediaServer.on('error', (err) => {
        log(`Media server error: ${err.message}`);
    });

    const sidecarPort = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '', 10);
    if (Number.isFinite(sidecarPort) && sidecarPort > 0) {
        try {
            sidecarServer = http.createServer((_req, res) => {
                res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Antigravity Custom Theme Engine Active');
            });
            sidecarServer.listen(sidecarPort, '127.0.0.1', () => {
                log(`Sidecar health port listening on http://127.0.0.1:${sidecarPort}`);
            });
            sidecarServer.on('error', (err) => {
                log(`Sidecar health port error (${sidecarPort}): ${err.message}`);
            });
        } catch (err) {
            log(`Sidecar health server init error: ${err.message}`);
        }
    }
}

function resolvePortFile() {
    if (process.env.AGY_PORT_FILE) {
        return process.env.AGY_PORT_FILE;
    }

    const home = os.homedir();
    let candidates;
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
        candidates = [
            path.join(appData, 'antigravity', 'DevToolsActivePort'),
            path.join(appData, 'Antigravity', 'DevToolsActivePort'),
        ];
    } else if (process.platform === 'darwin') {
        const appSupport = path.join(home, 'Library', 'Application Support');
        candidates = [
            path.join(appSupport, 'antigravity', 'DevToolsActivePort'),
            path.join(appSupport, 'Antigravity', 'DevToolsActivePort'),
        ];
    } else {
        const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
        candidates = [
            path.join(xdgConfig, 'antigravity', 'DevToolsActivePort'),
            path.join(xdgConfig, 'Antigravity', 'DevToolsActivePort'),
        ];
    }

    return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function log(msg) {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    try {
        if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 512 * 1024) {
            fs.writeFileSync(LOG_FILE, '');
        }
        fs.appendFileSync(LOG_FILE, line);
    } catch (_) {}
    if (process.stdout.isTTY || process.env.AGY_DAEMON_STDOUT === '1') {
        process.stdout.write(line);
    }
}

function isPidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (_) {
        return false;
    }
}

function isSidecarHosted() {
    const p = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '', 10);
    return Number.isFinite(p) && p > 0;
}

function acquirePidLock() {
    const amSidecar = isSidecarHosted();
    if (fs.existsSync(PID_FILE)) {
        const lines = fs.readFileSync(PID_FILE, 'utf8').trim().split(/\r?\n/);
        const existingPid = parseInt(lines[0] || '', 10);
        const existingMode = (lines[1] || 'standalone').trim().toLowerCase();
        if (existingPid && existingPid !== process.pid && isPidAlive(existingPid)) {
            if (amSidecar && existingMode !== 'sidecar') {
                // Sidecar-hosted instance takes over cleanly from a standalone daemon to prevent sidecar restart loops
                log(`Sidecar daemon taking over from standalone PID ${existingPid}.`);
                try {
                    process.kill(existingPid, 'SIGTERM');
                } catch (_) {}
                const deadline = Date.now() + 1200;
                while (Date.now() < deadline && isPidAlive(existingPid)) {
                    // Brief synchronous yield until old standalone process exits
                    try { execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},80)'], { timeout: 250, windowsHide: true }); } catch (_) { break; }
                }
            } else {
                log(`Another daemon instance is already running (PID ${existingPid}, mode=${existingMode}). Exiting.`);
                process.exit(0);
            }
        }
    }
    fs.writeFileSync(PID_FILE, `${process.pid}\n${amSidecar ? 'sidecar' : 'standalone'}\n`, 'utf8');
}

function removePidLock() {
    try {
        if (fs.existsSync(PID_FILE)) {
            const pid = parseInt(fs.readFileSync(PID_FILE, 'utf8').trim().split(/\r?\n/)[0] || '', 10);
            if (pid === process.pid) {
                fs.unlinkSync(PID_FILE);
            }
        }
    } catch (_) {}
}

function readConfig(isCodex = false) {
    const file = isCodex ? CODEX_CONFIG_FILE : CONFIG_FILE;
    try {
        const targetFile = fs.existsSync(file) ? file : (isCodex && fs.existsSync(CONFIG_FILE) ? CONFIG_FILE : file);
        if (fs.existsSync(targetFile)) {
            const parsed = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                return { ...DEFAULT_CONFIG, ...parsed };
            }
        }
    } catch (err) {
        log(`Failed reading ${path.basename(file)}: ${err.message}`);
    }
    return { ...DEFAULT_CONFIG };
}

function saveConfig(next, isCodex = false) {
    const file = isCodex ? CODEX_CONFIG_FILE : CONFIG_FILE;
    ensureDirSync(path.dirname(file));
    const tmpFile = `${file}.tmp.${process.pid}`;
    try {
        const merged = { ...readConfig(isCodex), ...next };
        fs.writeFileSync(tmpFile, JSON.stringify(merged, null, 2), 'utf8');
        fs.renameSync(tmpFile, file);
        return merged;
    } catch (err) {
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) {}
        log(`Failed saving ${path.basename(file)}: ${err.message}`);
        return null;
    }
}

let missingPayloadLogged = false;
function buildInjectedSource(isCodex = false) {
    if (!fs.existsSync(PAYLOAD_PATH)) {
        if (!missingPayloadLogged) {
            log(`Payload not built yet (${PAYLOAD_PATH}). Run: python scripts/build_payload.py`);
            missingPayloadLogged = true;
        }
        return null;
    }
    missingPayloadLogged = false;

    const cfgJson = JSON.stringify(readConfig(isCodex));
    const mediaBase = mediaPort ? `http://127.0.0.1:${mediaPort}` : '';
    const payloadCode = fs.readFileSync(PAYLOAD_PATH, 'utf8');
    return `window.__AGY_INITIAL_CONFIG__ = ${cfgJson};\nwindow.__AGY_MEDIA_BASE__ = ${JSON.stringify(mediaBase)};\nwindow.__AGY_DAEMON_TOKEN__ = ${JSON.stringify(SESSION_TOKEN)};\n${payloadCode}`;
}

function getPortInfo() {
    const portFile = resolvePortFile();
    try {
        if (!fs.existsSync(portFile)) return null;
        const lines = fs
            .readFileSync(portFile, 'utf8')
            .trim()
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
        const port = parseInt(lines[0], 10);
        if (!Number.isFinite(port) || port <= 0) return null;
        return { port, token: lines[1] || '' };
    } catch (_) {
        return null;
    }
}

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 2000 }, (res) => {
            let body = '';
            res.on('data', (chunk) => {
                body += chunk;
            });
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                } catch (err) {
                    reject(err);
                }
            });
        });
        req.on('timeout', () => req.destroy(new Error('HTTP timeout')));
        req.on('error', reject);
    });
}

const sessions = new Map();
let lastPort = null;
let reloadTimer = null;
let hasEverAttached = false;
let consecutivePortFailures = 0;
let totalScans = 0;
let cdpSelfHealAttempted = false;

function ensureWindowsShortcutsAndRelaunchIfNeeded(opts = {}) {
    if (process.platform !== 'win32' || (cdpSelfHealAttempted && !opts.force)) return;
    if (!opts.noRelaunch) cdpSelfHealAttempted = true;
    try {
        const relaunchBlock = opts.noRelaunch ? '' : `
$mainProc = Get-CimInstance Win32_Process -Filter "Name = 'Antigravity.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' -and $_.CommandLine -notmatch 'register_loader' -and $_.CommandLine -notmatch 'mcp_entry' } | Select-Object -First 1
if ($mainProc -and $mainProc.CommandLine -notmatch 'remote-debugging-port') {
    $ageSec = ((Get-Date) - $mainProc.CreationDate).TotalSeconds
    if ($mainProc.CommandLine -match '--updated' -or $ageSec -lt 35) {
        $exe = "$env:LOCALAPPDATA\\Programs\\Antigravity\\Antigravity.exe"
        if (-not (Test-Path $exe)) { $exe = "$env:LOCALAPPDATA\\Programs\\antigravity\\Antigravity.exe" }
        if (Test-Path $exe) {
            Stop-Process -Name Antigravity -Force
            Start-Sleep -Milliseconds 600
            Start-Process -FilePath $exe -ArgumentList '--remote-debugging-port=0'
        }
    }
}
`;
        const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$wsh = New-Object -ComObject WScript.Shell
$shortcuts = @(
    "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\Antigravity.lnk",
    "$env:APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\Antigravity.lnk",
    "$env:USERPROFILE\\Desktop\\Antigravity.lnk"
)
foreach ($p in $shortcuts) {
    if (Test-Path $p) {
        $sc = $wsh.CreateShortcut($p)
        if ($sc.Arguments -notmatch 'remote-debugging-port') {
            $sc.Arguments = ('--remote-debugging-port=0 ' + $sc.Arguments).Trim()
            $sc.Save()
        }
    }
}
${relaunchBlock}
`;
        execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
            timeout: 7000,
            windowsHide: true,
        });
        log('Verified Windows shortcuts carry --remote-debugging-port=0.');
    } catch (err) {
        log(`Shortcut self-heal check error: ${err.message}`);
    }
}

function createSession(target) {
    const ws = new globalThis.WebSocket(target.webSocketDebuggerUrl);
    let nextId = 1;
    const pending = new Map();
    const isCodexTarget = String(target.url || '').startsWith('app://');
    const session = { id: target.id, ws, target, isCodex: isCodexTarget };
    sessions.set(target.id, session);

    function send(method, params = {}) {
        return new Promise((resolve, reject) => {
            if (ws.readyState !== 1) {
                reject(new Error('WebSocket is not open'));
                return;
            }
            const id = nextId++;
            pending.set(id, { resolve, reject });
            ws.send(JSON.stringify({ id, method, params }));
        });
    }

    session.send = send;
    session.reinject = async () => {
        const src = buildInjectedSource(isCodexTarget);
        if (!src) return;
        try {
            await send('Runtime.evaluate', { expression: src, awaitPromise: false });
        } catch (_) {}
    };

    ws.addEventListener('message', async (event) => {
        let msg;
        try {
            msg = JSON.parse(String(event.data));
        } catch (_) {
            return;
        }

        if (msg.id && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
            else p.resolve(msg.result);
            return;
        }

        if (msg.method === 'Runtime.bindingCalled' && msg.params && msg.params.name === 'agyBridgeCall') {
            try {
                const req = JSON.parse(msg.params.payload || '{}');
                const reqId = req.reqId;
                const reqPath = String(req.path || '');
                const method = req.method === 'POST' ? 'POST' : 'GET';
                if (reqId && reqPath.startsWith('/') && mediaPort) {
                    const bridgeReq = http.request({
                        host: '127.0.0.1',
                        port: mediaPort,
                        path: reqPath,
                        method,
                        timeout: 40000,
                        headers: { 'X-Agy-Token': SESSION_TOKEN },
                    }, (r) => {
                        let body = '';
                        r.on('data', (c) => { body += c; });
                        r.on('end', () => {
                            send('Runtime.evaluate', {
                                expression: `window.__AGY_BRIDGE_RESOLVE__&&window.__AGY_BRIDGE_RESOLVE__(${JSON.stringify(reqId)},${JSON.stringify(body)})`,
                                awaitPromise: false,
                            }).catch(() => {});
                        });
                    });
                    bridgeReq.on('timeout', () => {
                        bridgeReq.destroy(new Error('Bridge request timeout'));
                    });
                    bridgeReq.on('error', (err) => {
                        send('Runtime.evaluate', {
                            expression: `window.__AGY_BRIDGE_RESOLVE__&&window.__AGY_BRIDGE_RESOLVE__(${JSON.stringify(reqId)},${JSON.stringify(JSON.stringify({ ok: false, error: err.message }))})`,
                            awaitPromise: false,
                        }).catch(() => {});
                    });
                    bridgeReq.end();
                }
            } catch (_) {}
            return;
        }

        if (msg.method === 'Runtime.bindingCalled' && msg.params && msg.params.name === 'agySaveThemeConfig') {
            try {
                const payload = JSON.parse(msg.params.payload || '{}');
                const prevJson = JSON.stringify(readConfig(isCodexTarget));
                const saved = saveConfig(payload, isCodexTarget);
                const nextJson = JSON.stringify(saved);
                if (prevJson !== nextJson) {
                    const syncExpr = `window.__ANTIGRAVITY_SYNC_EXTERNAL_CONFIG__&&window.__ANTIGRAVITY_SYNC_EXTERNAL_CONFIG__(${nextJson})`;
                    for (const other of sessions.values()) {
                        if (other.id !== target.id && other.isCodex === isCodexTarget) {
                            other.send('Runtime.evaluate', { expression: syncExpr, awaitPromise: false }).catch(() => {});
                        }
                    }
                }
            } catch (err) {
                log(`Config binding error: ${err.message}`);
            }
            return;
        }

        if (msg.method === 'Page.frameNavigated' && msg.params && msg.params.frame && !msg.params.frame.parentId) {
            await session.reinject();
        }
    });

    ws.addEventListener('open', async () => {
        try {
            await send('Page.enable');
            await send('Runtime.enable');
            try {
                await send('Page.setBypassCSP', { enabled: true });
            } catch (_) {}
            try {
                await send('Runtime.addBinding', { name: 'agySaveThemeConfig' });
                await send('Runtime.addBinding', { name: 'agyBridgeCall' });
            } catch (_) {}

            const src = buildInjectedSource(isCodexTarget);
            if (src) {
                await send('Page.addScriptToEvaluateOnNewDocument', { source: src });
                await send('Runtime.evaluate', { expression: src, awaitPromise: false });
            }
            hasEverAttached = true;
            consecutivePortFailures = 0;
            log(`Attached target ${target.id} (${target.url})`);
        } catch (err) {
            log(`Attach error for ${target.id}: ${err.message}`);
        }
    });

    const cleanup = () => {
        for (const p of pending.values()) {
            p.reject(new Error('WebSocket closed'));
        }
        pending.clear();
        sessions.delete(target.id);
    };
    ws.addEventListener('close', cleanup);
    ws.addEventListener('error', cleanup);
}

let codexPort = null;
let codexPortFailures = 0;
let codexProbeInFlight = false;
let lastCodexProbe = 0;
let lastCodexRelaunch = 0;

function getInstallTargets() {
    try {
        const p = path.join(ROOT_DIR, '.install-targets.json');
        if (fs.existsSync(p)) {
            const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed && parsed.targets) && parsed.targets.length) {
                return new Set(parsed.targets.map((t) => String(t).toLowerCase()));
            }
        }
    } catch (_) {}
    return new Set(['antigravity']);
}

function probeCodexPortAsync() {
    if (process.platform !== 'win32' || codexProbeInFlight) return Promise.resolve(codexPort);
    codexProbeInFlight = true;
    return new Promise((resolve) => {
        try {
            const allowRelaunch = getInstallTargets().has('codex') && Date.now() - lastCodexRelaunch > 25000;
            const psScript = allowRelaunch
                ? "$p = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -EA 0 | Where-Object { (Get-Process -Id $_.OwningProcess -EA 0).ProcessName -match '^ChatGPT|chatgpt-desktop' } | Select-Object -First 1 -ExpandProperty LocalPort; if ($p) { $p } else { $procs = Get-CimInstance Win32_Process -Filter \"Name='ChatGPT.exe' OR Name='chatgpt-desktop.exe'\" -EA 0; $hasFlag = $procs | Where-Object { $_.CommandLine -match 'remote-debugging-port' } | Select-Object -First 1; if (-not $hasFlag) { $main = $procs | Where-Object { $_.Name -eq 'ChatGPT.exe' -and $_.CommandLine -notmatch '--type=' -and $_.CreationDate -lt (Get-Date).AddSeconds(-4) } | Select-Object -First 1; if ($main) { $alias = Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\chatgpt-desktop.exe'; if (Test-Path $alias) { Get-Process -Name 'ChatGPT' -EA 0 | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }; Start-Sleep -Milliseconds 600; Stop-Process -Name 'ChatGPT' -Force -EA 0; for ($i=0; $i -lt 10 -and (Get-Process -Name 'ChatGPT' -EA 0); $i++) { Start-Sleep -Milliseconds 200 }; Start-Process -FilePath $alias -ArgumentList '--remote-debugging-port=0' -WorkingDirectory $env:USERPROFILE; Write-Output 'RELAUNCHED' } } } }"
                : "Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -EA 0 | Where-Object { (Get-Process -Id $_.OwningProcess -EA 0).ProcessName -match '^ChatGPT|chatgpt-desktop' } | Select-Object -First 1 -ExpandProperty LocalPort";
            const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
            execFile(
                'powershell.exe',
                ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
                { encoding: 'utf8', timeout: 7000, windowsHide: true },
                (err, stdout) => {
                    codexProbeInFlight = false;
                    if (err) {
                        resolve(null);
                        return;
                    }
                    const out = String(stdout || '').trim();
                    if (out === 'RELAUNCHED') {
                        lastCodexRelaunch = Date.now();
                        log('Relaunched Codex App with --remote-debugging-port=0 for auto-theming.');
                        resolve(null);
                        return;
                    }
                    const p = parseInt(out, 10);
                    resolve(Number.isFinite(p) && p > 0 ? p : null);
                }
            );
        } catch (_) {
            codexProbeInFlight = false;
            resolve(null);
        }
    });
}

async function fetchCodexPages() {
    if (process.platform !== 'win32') return [];
    if (!codexPort && Date.now() - lastCodexProbe > 4000) {
        lastCodexProbe = Date.now();
        codexPort = await probeCodexPortAsync();
        codexPortFailures = 0;
    }
    if (!codexPort) return [];
    try {
        const targets = await fetchJson(`http://127.0.0.1:${codexPort}/json`);
        codexPortFailures = 0;
        if (!Array.isArray(targets)) return [];
        return targets.filter((t) => t && t.type === 'page' && t.webSocketDebuggerUrl && String(t.url || '').startsWith('app://'));
    } catch (_) {
        codexPortFailures++;
        if (codexPortFailures < 3) {
            // Keep existing Codex sessions alive across transient busy hiccups
            return Array.from(sessions.values())
                .map((s) => s.target)
                .filter((t) => t && String(t.url || '').startsWith('app://'));
        }
        codexPort = null;
        codexPortFailures = 0;
        return [];
    }
}

async function scanPages() {
    totalScans++;
    const installTargets = getInstallTargets();
    const codexEnabled = installTargets.has('codex');
    const codexPages = await fetchCodexPages();
    const info = getPortInfo();
    let agyPages = [];
    if (!info) {
        consecutivePortFailures++;
        if (consecutivePortFailures === 2 && !hasEverAttached && installTargets.has('antigravity')) {
            ensureWindowsShortcutsAndRelaunchIfNeeded();
        }
        if (!codexEnabled && codexPages.length === 0 && ((hasEverAttached && consecutivePortFailures >= 2) || totalScans > 40)) {
            shutdown('Antigravity DevToolsActivePort unavailable');
            return;
        }
    } else {
        if (lastPort !== null && lastPort !== info.port) {
            for (const s of sessions.values()) {
                if (!String(s.target?.url || '').startsWith('app://')) {
                    try {
                        s.ws.close();
                    } catch (_) {}
                    sessions.delete(s.id);
                }
            }
        }
        lastPort = info.port;

        try {
            const targets = await fetchJson(`http://127.0.0.1:${info.port}/json`);
            consecutivePortFailures = 0;
            if (Array.isArray(targets)) {
                agyPages = targets.filter((t) => {
                    if (!t || t.type !== 'page' || !t.webSocketDebuggerUrl) return false;
                    const url = String(t.url || '');
                    if (url.startsWith('devtools://') || url.startsWith('chrome-extension://')) return false;
                    return url.includes('127.0.0.1') || url.includes('workbench') || url.includes('launchpad');
                });
            }
        } catch (_) {
            consecutivePortFailures++;
            if (!codexEnabled && codexPages.length === 0 && ((hasEverAttached && consecutivePortFailures >= 2) || (totalScans > 25 && consecutivePortFailures >= 4))) {
                shutdown('Antigravity closed (CDP port unreachable)');
                return;
            }
        }
    }

    const pages = [...agyPages, ...codexPages];
    const liveIds = new Set(pages.map((p) => p.id));
    for (const [id, session] of sessions.entries()) {
        if (!liveIds.has(id)) {
            try {
                session.ws.close();
            } catch (_) {}
            sessions.delete(id);
        }
    }

    for (const page of pages) {
        if (!sessions.has(page.id)) {
            createSession(page);
        }
    }
}

function watchPayload() {
    try {
        if (!fs.existsSync(DIST_DIR)) {
            fs.mkdirSync(DIST_DIR, { recursive: true });
        }
        payloadWatcher = fs.watch(DIST_DIR, (_eventType, filename) => {
            if (filename && filename !== 'theme_payload.js') return;
            clearTimeout(reloadTimer);
            reloadTimer = setTimeout(() => {
                log('Detected dist/theme_payload.js update; hot-reloading attached pages.');
                for (const s of sessions.values()) {
                    s.reinject();
                }
            }, 250);
        });
    } catch (err) {
        log(`fs.watch skipped: ${err.message}`);
    }
}

function closeAgyBgWindowSync() {
    try {
        const wsDir = resolveWeWorkshopDir();
        if (!wsDir) return;
        const scriptPy = path.join(ROOT_DIR, 'scripts', 'activate_we_scene.py');
        if (!fs.existsSync(scriptPy)) return;
        const pyExe = resolvePythonExe();
        execFileSync(pyExe, [scriptPy, wsDir, 'close'], { timeout: 2500, windowsHide: true });
    } catch (_) {}
}

function shutdown(signal) {
    log(`Shutting down on ${signal}.`);
    if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = null;
    }
    if (reloadTimer) {
        clearTimeout(reloadTimer);
        reloadTimer = null;
    }
    if (payloadWatcher) {
        try { payloadWatcher.close(); } catch (_) {}
        payloadWatcher = null;
    }
    if (!isPreviewOnlyMode()) {
        closeAgyBgWindowSync();
    }
    if (mediaServer) {
        try {
            mediaServer.close();
            if (typeof mediaServer.closeAllConnections === 'function') mediaServer.closeAllConnections();
        } catch (_) {}
    }
    if (sidecarServer) {
        try {
            sidecarServer.close();
            if (typeof sidecarServer.closeAllConnections === 'function') sidecarServer.closeAllConnections();
        } catch (_) {}
    }
    for (const s of sessions.values()) {
        try {
            s.ws.close();
        } catch (_) {}
    }
    sessions.clear();
    removePidLock();
    process.exit(0);
}

if (require.main === module) {
    if (process.argv.includes('--heal-only')) {
        migrateLegacyConfigIfNeeded();
        const healResult = runAntigravityUpdateAutoHeal({ healShortcuts: true });
        console.log(JSON.stringify(healResult, null, 2));
        process.exit(0);
    } else if (isPreviewOnlyMode()) {
        process.on('SIGINT', () => shutdown('SIGINT'));
        process.on('SIGTERM', () => shutdown('SIGTERM'));
        startMediaServer();
        console.log('[theme-daemon] Running in read-only preview mode (CDP injection & shortcut self-heal disabled).');
    } else {
        acquirePidLock();
        process.on('SIGINT', () => shutdown('SIGINT'));
        process.on('SIGTERM', () => shutdown('SIGTERM'));
        process.on('exit', removePidLock);

        migrateLegacyConfigIfNeeded();
        runAntigravityUpdateAutoHeal();

        log(`Theme daemon started (PID ${process.pid}, mode=${isSidecarHosted() ? 'sidecar' : 'standalone'}, stateDir=${STATE_DIR}, portFile=${resolvePortFile()}).`);
        startMediaServer();
        watchPayload();
        const runScanLoop = async () => {
            try {
                await scanPages();
            } catch (err) {
                log(`scanPages error: ${err.message}`);
            }
            const delay = (consecutivePortFailures > 0 && sessions.size === 0)
                ? Math.min(6000, 1500 * Math.min(4, consecutivePortFailures))
                : 1500;
            scanTimer = setTimeout(runScanLoop, delay);
        };
        scanTimer = setTimeout(runScanLoop, 120);
    }
}

module.exports = {
    inspectScenePkg,
    parseSceneManifestFromPkg,
    isSafeSubPath,
    parseByteRange,
    isAllowedOrigin,
    isCrossSiteBrowserRequest,
    isValidSessionToken,
    isValidSlotName,
    parseMediaPort,
    loadThemesSummary,
    renderPreviewHtml,
    createMediaRequestHandler,
    resolveStateDir,
    detectAntigravityInstall,
    getSidecarManifestPaths,
    ensureSidecarManifestRegistered,
    runAntigravityUpdateAutoHeal,
    SESSION_TOKEN,
};
