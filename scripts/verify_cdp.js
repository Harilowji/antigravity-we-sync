#!/usr/bin/env node
'use strict';

/**
 * Non-destructive live CDP verifier for Antigravity Custom Theme.
 * Inspects injected DOM layers, Zero-Live-Blur compliance, composer pill contrast,
 * split-browser hole cutout state, and scroll/layout metrics on open Antigravity pages.
 */

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

if (typeof globalThis.WebSocket !== 'function') {
    console.error('[verify-cdp] Node.js >= 22 is required.');
    process.exit(1);
}

function resolvePortFile() {
    if (process.env.AGY_PORT_FILE) return process.env.AGY_PORT_FILE;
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
        const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
        candidates = [
            path.join(xdg, 'antigravity', 'DevToolsActivePort'),
            path.join(xdg, 'Antigravity', 'DevToolsActivePort'),
        ];
    }
    return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: 2500 }, (res) => {
            let body = '';
            res.on('data', (c) => {
                body += c;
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

function evaluatePage(wsUrl, expression) {
    return new Promise((resolve, reject) => {
        const ws = new globalThis.WebSocket(wsUrl);
        const timer = setTimeout(() => {
            try {
                ws.close();
            } catch (_) {}
            reject(new Error('CDP evaluation timeout'));
        }, 4000);

        ws.addEventListener('open', () => {
            ws.send(
                JSON.stringify({
                    id: 1,
                    method: 'Runtime.evaluate',
                    params: { expression, returnByValue: true, awaitPromise: true },
                })
            );
        });
        ws.addEventListener('message', (event) => {
            try {
                const msg = JSON.parse(String(event.data));
                if (msg.id === 1) {
                    clearTimeout(timer);
                    ws.close();
                    if (msg.error) reject(new Error(msg.error.message));
                    else if (msg.result && msg.result.exceptionDetails) {
                        reject(new Error(msg.result.exceptionDetails.text || 'Runtime exception'));
                    } else {
                        resolve(msg.result && msg.result.result ? msg.result.result.value : null);
                    }
                }
            } catch (_) {}
        });
        ws.addEventListener('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

const INSPECT_EXPR = `(() => {
    const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const styleEl = document.getElementById('antigravity-custom-theme-active');
    const shellEl = document.querySelector('.agy-shell');
    const mainGrid = document.querySelector('[data-testid="aux-pane-split"], div.flex.h-full.flex-col.overflow-hidden.relative > div.flex.flex-1.flex-row.overflow-hidden.relative');
    const projPill = document.querySelector('[data-testid="project-selector-trigger"]');
    const envPill = document.querySelector('[data-testid="location-selector-trigger"], [aria-label="Select Environment"]');
    const sidebarTrigger = document.getElementById('agy-custom-theme-sidebar-btn');
    const composerEl = document.querySelector('.surface-composer, .surface-composer-card, div.relative.flex.flex-col.rounded-lg.border');
    const snowEl = document.querySelector('[data-testid="holiday-snow-overlay"]');
    const composerBeforeDisplay = composerEl ? getComputedStyle(composerEl, '::before').display : null;
    const scrollers = Array.from(document.querySelectorAll('.overflow-y-auto, [data-main-content-body], [data-side-panel-body]'));
    const liveBlurScrollers = scrollers.filter((el) => /blur\\(/i.test(getComputedStyle(el).backdropFilter || ''));
    const shellBackdrop = shellEl ? (getComputedStyle(shellEl).backdropFilter || 'none') : 'none';
    const hasLiveBlurRule = /blur\\(/i.test(shellBackdrop) || liveBlurScrollers.length > 0;

    const coreSelectorSpec = [
        { key: 'shell', selector: '.agy-shell', required: true },
        { key: 'sidebarSplit', selector: '[data-testid="sidebar-split"]', required: true },
        { key: 'auxPaneSplit', selector: '[data-testid="aux-pane-split"]', required: true },
        { key: 'sidebarNavItems', selector: '[data-testid="sidebar-navigation-items"]', required: true },
        { key: 'settingsTrigger', selector: '#agy-custom-theme-sidebar-btn', required: true },
        { key: 'titlebar', selector: '[class*="@container/titlebar"]', required: true },
        { key: 'composer', selector: '.surface-composer', required: true },
        { key: 'composerCard', selector: '.surface-composer-card', required: true },
        { key: 'projectPill', selector: '[data-testid="project-selector-trigger"]', required: false },
        { key: 'locationPill', selector: '[data-testid="location-selector-trigger"], [aria-label="Select Environment"]', required: false },
        { key: 'snowOverlay', selector: '[data-testid="holiday-snow-overlay"]', required: false },
    ];
    const selectors = {};
    for (const item of coreSelectorSpec) {
        const el = document.querySelector(item.selector);
        const rect = rectOf(el);
        selectors[item.key] = {
            selector: item.selector,
            required: item.required,
            found: Boolean(el),
            rect,
            visible: Boolean(rect && rect.w > 0 && rect.h > 0),
        };
    }

    const agyVars = {};
    if (shellEl) {
        const cs = getComputedStyle(shellEl);
        for (const k of ['--agy-sidebar-w', '--agy-hdr-h', '--agy-hole-clip', '--agy-static-wp', '--agy-l-glass-bg']) {
            agyVars[k] = (shellEl.style.getPropertyValue(k) || cs.getPropertyValue(k) || '').trim();
        }
    }

    const liveHints = {
        testIds: Array.from(new Set(Array.from(document.querySelectorAll('[data-testid]')).map((e) => e.getAttribute('data-testid')).filter(Boolean))).slice(0, 60),
        composerClasses: composerEl && typeof composerEl.className === 'string' ? composerEl.className.slice(0, 140) : null,
        snowActive: Boolean(snowEl),
        composerBeforeDisplay,
    };

    return {
        url: location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        themeActive: Boolean(styleEl),
        activeTheme: localStorage.getItem('agy_theme_v3') || null,
        shellFound: Boolean(shellEl),
        liveWpActive: Boolean(document.getElementById('agy-live-wp-layer')),
        shellBgImagePresent: Boolean(document.getElementById('agy-live-wp-layer')) || (shellEl ? getComputedStyle(shellEl).backgroundImage !== 'none' : false),
        hasBrowserHole: document.body.dataset.hasBrowserHole || null,
        shellHoleActive: shellEl ? shellEl.getAttribute('data-agy-hole-active') : null,
        mainGridFound: Boolean(mainGrid),
        projectPillBg: projPill ? getComputedStyle(projPill).backgroundColor : null,
        envPillBg: envPill ? getComputedStyle(envPill).backgroundColor : null,
        scrollerCount: scrollers.length,
        liveBlurScrollerCount: liveBlurScrollers.length,
        hasLiveBlurRule,
        settingsTriggerPresent: Boolean(sidebarTrigger),
        composerPresent: Boolean(composerEl),
        snowOverlayPresent: Boolean(snowEl),
        snowOrnamentSuppressed: !snowEl || composerBeforeDisplay === 'none',
        selectors,
        agyVars,
        liveHints,
    };
})()`;

function evaluateHealthcheckReport(report) {
    const mismatches = [];
    if (!report || !report.themeActive) {
        mismatches.push({ type: 'style', key: 'themeActive', expected: true, actual: Boolean(report && report.themeActive) });
    }
    if (report && report.hasLiveBlurRule) {
        mismatches.push({ type: 'gpu-hygiene', key: 'hasLiveBlurRule', expected: false, actual: true });
    }
    const selectors = (report && report.selectors) || {};
    for (const [key, info] of Object.entries(selectors)) {
        if (!info || !info.required) continue;
        if (!info.found) {
            mismatches.push({ type: 'selector-missing', key, selector: info.selector, actual: null });
        } else if (!info.visible) {
            mismatches.push({ type: 'zero-rect', key, selector: info.selector, rect: info.rect });
        }
    }
    const vars = (report && report.agyVars) || {};
    for (const reqVar of ['--agy-sidebar-w', '--agy-hdr-h']) {
        const val = String(vars[reqVar] || '').trim();
        if (!val || !/^\d+(\.\d+)?px$/.test(val) || parseFloat(val) <= 0) {
            mismatches.push({ type: 'css-var', key: reqVar, expected: '>0px', actual: val || null });
        }
    }
    if (report && report.snowOverlayPresent && !report.snowOrnamentSuppressed) {
        mismatches.push({
            type: 'seasonal-clash',
            key: 'snowOrnamentSuppressed',
            expected: 'none',
            actual: report.liveHints && report.liveHints.composerBeforeDisplay,
        });
    }
    return {
        ok: mismatches.length === 0,
        mismatches,
    };
}

const { execFileSync } = require('child_process');

function probeCodexPort() {
    if (process.platform !== 'win32') return null;
    try {
        const out = execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-WindowStyle',
                'Hidden',
                '-Command',
                "Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -EA 0 | Where-Object { (Get-Process -Id $_.OwningProcess -EA 0).ProcessName -eq 'ChatGPT' } | Select-Object -First 1 -ExpandProperty LocalPort",
            ],
            { encoding: 'utf8', timeout: 2500, windowsHide: true }
        ).trim();
        const p = parseInt(out, 10);
        return Number.isFinite(p) && p > 0 ? p : null;
    } catch (_) {
        return null;
    }
}

async function main() {
    const argIdx = process.argv.indexOf('--target');
    const targetMode = (argIdx !== -1 && process.argv[argIdx + 1]) ? process.argv[argIdx + 1].toLowerCase() : 'all';
    const isHealthcheck = process.argv.includes('--healthcheck');
    const outIdx = process.argv.indexOf('--out');
    const diffOutPath = (outIdx !== -1 && process.argv[outIdx + 1])
        ? path.resolve(process.argv[outIdx + 1])
        : path.resolve(__dirname, '..', 'dom_snapshot_diff.json');
    const pages = [];

    if (targetMode === 'all' || targetMode === 'antigravity') {
        const portFile = resolvePortFile();
        if (fs.existsSync(portFile)) {
            try {
                const port = parseInt(fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0], 10);
                const targets = await fetchJson(`http://127.0.0.1:${port}/json`);
                for (const t of (Array.isArray(targets) ? targets : [])) {
                    if (t && t.type === 'page' && t.webSocketDebuggerUrl && String(t.url || '').includes('127.0.0.1')) {
                        pages.push({ app: 'antigravity', ...t });
                    }
                }
            } catch (_) {}
        }
    }

    if (targetMode === 'all' || targetMode === 'codex') {
        const codexPort = probeCodexPort();
        if (codexPort) {
            try {
                const targets = await fetchJson(`http://127.0.0.1:${codexPort}/json`);
                for (const t of (Array.isArray(targets) ? targets : [])) {
                    if (t && t.type === 'page' && t.webSocketDebuggerUrl && String(t.url || '').startsWith('app://')) {
                        pages.push({ app: 'codex', ...t });
                    }
                }
            } catch (_) {}
        }
    }

    if (pages.length === 0) {
        console.error(`[verify-cdp] No running CDP page targets found (target=${targetMode}).`);
        process.exit(1);
    }

    const results = [];
    for (const page of pages) {
        const report = await evaluatePage(page.webSocketDebuggerUrl, INSPECT_EXPR);
        results.push({ app: page.app, id: page.id, title: page.title, ...report });
    }

    if (isHealthcheck) {
        const agyResults = results.filter((r) => r.app === 'antigravity');
        const evalList = (agyResults.length ? agyResults : results).map((r) => ({
            page: { app: r.app, id: r.id, url: r.url, viewport: r.viewport },
            ...evaluateHealthcheckReport(r),
            agyVars: r.agyVars,
            selectors: r.selectors,
            liveHints: r.liveHints,
        }));
        const failed = evalList.filter((e) => !e.ok);
        if (failed.length > 0) {
            const snapshotDiff = {
                generatedAt: new Date().toISOString(),
                status: 'mismatch',
                pagesChecked: evalList.length,
                failedPages: failed.map((f) => ({
                    page: f.page,
                    mismatches: f.mismatches,
                    agyVars: f.agyVars,
                    liveHints: f.liveHints,
                })),
            };
            fs.writeFileSync(diffOutPath, JSON.stringify(snapshotDiff, null, 2), 'utf8');
            console.error(`[verify-cdp] HEALTHCHECK FAIL: ${failed.length}/${evalList.length} page(s) have mismatches. Wrote ${diffOutPath}`);
            console.error(JSON.stringify(snapshotDiff.failedPages.map((f) => f.mismatches), null, 2));
            process.exit(1);
        }
        if (fs.existsSync(diffOutPath) && outIdx === -1) {
            try { fs.unlinkSync(diffOutPath); } catch (_) {}
        }
        const summary = evalList.map((e) => ({
            url: e.page.url,
            selectorsPassed: Object.values(e.selectors || {}).filter((s) => s.required && s.found && s.visible).length,
            agyVars: e.agyVars,
            snowActive: Boolean(e.liveHints && e.liveHints.snowActive),
        }));
        console.log(JSON.stringify({ status: 'ok', summary }, null, 2));
        console.log(`[verify-cdp] HEALTHCHECK PASS: ${evalList.length}/${evalList.length} page(s) verified (core selectors, rects, --agy-* vars, zero live blur).`);
        return;
    }

    const compactResults = results.map(({ liveHints, ...rest }) => rest);
    console.log(JSON.stringify(compactResults, null, 2));

    const themedPages = results.filter((r) => r.themeActive);
    if (themedPages.length === 0) {
        console.error('[verify-cdp] FAIL: #antigravity-custom-theme-active not active on any page.');
        process.exit(1);
    }
    if (themedPages.some((r) => r.hasLiveBlurRule)) {
        console.error('[verify-cdp] FAIL: Detected backdrop-filter blur rule in injected style.');
        process.exit(1);
    }
    console.log(`[verify-cdp] PASS: ${themedPages.length}/${results.length} page(s) themed with zero live blur.`);
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[verify-cdp] Error: ${err.message}`);
        process.exit(1);
    });
}

module.exports = {
    INSPECT_EXPR,
    evaluateHealthcheckReport,
    resolvePortFile,
};
