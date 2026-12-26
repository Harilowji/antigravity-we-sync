import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isSafeSubPath, parseByteRange } = require('../daemon/range.js');
const { inspectScenePkg, parseSceneManifestFromPkg } = require('../daemon/pkg_parser.js');
const {
  isAllowedOrigin,
  isValidSessionToken,
  isValidSlotName,
  createMediaRequestHandler,
  SESSION_TOKEN,
} = require('../daemon/theme_daemon.js');

function buildMockPkg(entries) {
  const ver = Buffer.from('PKGV0001', 'utf8');
  const headerParts = [Buffer.alloc(4)];
  headerParts[0].writeUInt32LE(ver.length, 0);
  headerParts.push(ver);
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(entries.length, 0);
  headerParts.push(countBuf);

  let offset = 0;
  const dataParts = [];
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const meta = Buffer.alloc(4 + nameBuf.length + 8);
    meta.writeUInt32LE(nameBuf.length, 0);
    nameBuf.copy(meta, 4);
    meta.writeUInt32LE(offset, 4 + nameBuf.length);
    meta.writeUInt32LE(data.length, 4 + nameBuf.length + 4);
    headerParts.push(meta);
    dataParts.push(data);
    offset += data.length;
  }
  return Buffer.concat([...headerParts, ...dataParts]);
}

function httpRequest(port, method, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      agent: false,
      headers: { Connection: 'close', ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('isSafeSubPath blocks sibling prefix collisions, parent traversal, and null bytes', () => {
  const base = path.resolve('workshop/123');
  assert.equal(isSafeSubPath(base, path.join(base, 'preview.jpg')), true);
  assert.equal(isSafeSubPath(base, base), true);
  assert.equal(isSafeSubPath(base, path.resolve('workshop/1234/secret.txt')), false);
  assert.equal(isSafeSubPath(base, path.join(base, '..', '1234', 'video.mp4')), false);
  assert.equal(isSafeSubPath(base, path.join(base, 'bad\0file.jpg')), false);
});

test('parseByteRange handles valid, suffix, out-of-bounds, NaN, and overflow ranges', () => {
  assert.deepEqual(parseByteRange('bytes=0-9', 100), { invalid: false, start: 0, end: 9 });
  assert.deepEqual(parseByteRange('bytes=-20', 100), { invalid: false, start: 80, end: 99 });
  assert.deepEqual(parseByteRange('bytes=150-200', 100), { invalid: true });
  assert.deepEqual(parseByteRange('bytes=0-10', 0), { invalid: true });
  assert.deepEqual(parseByteRange('bytes=0-10', Number.NaN), { invalid: true });
  assert.deepEqual(parseByteRange('bytes=99999999999999999999-', 100), { invalid: true });
});

test('inspectScenePkg preserves width/height order even with earlier height keys and parseSceneManifestFromPkg checks bounds', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy_pkg_'));
  try {
    const pkgPath = path.join(tmpDir, 'scene.pkg');
    // Put an earlier "height" key before orthogonalprojection to verify width/height aren't swapped
    const sceneJson = Buffer.from(JSON.stringify({
      camera: { height: 10 },
      orthogonalprojection: { width: 1920, height: 1080 },
      objects: [{ name: 'sakura_petal', effects: [{ file: 'foliage_sway' }] }],
    }));
    const fakePng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(30000, 0x11),
    ]);
    fs.writeFileSync(pkgPath, buildMockPkg([
      { name: 'scene.json', data: sceneJson },
      { name: 'materials/bg.tex', data: fakePng },
    ]));

    const info = inspectScenePkg(pkgPath);
    assert.ok(info);
    assert.equal(info.mediaKind, 'image');
    assert.equal(info.mime, 'image/png');
    assert.deepEqual(info.dims, { width: 1920, height: 1080 });

    const manifest = parseSceneManifestFromPkg(pkgPath, 'Forest');
    assert.equal(manifest.ok, true);
    assert.ok(manifest.particles.includes('petal'));
    assert.ok(manifest.windStrength > 0.35);

    // Out-of-bounds scene.json offset should gracefully fall back to default manifest without crashing
    const corruptPkgPath = path.join(tmpDir, 'corrupt.pkg');
    const ver = Buffer.from('PKGV0001', 'utf8');
    const nameBuf = Buffer.from('scene.json', 'utf8');
    const hdr = Buffer.alloc(4 + ver.length + 4 + 4 + nameBuf.length + 8 + 64);
    let p = 0;
    hdr.writeUInt32LE(ver.length, p); p += 4;
    ver.copy(hdr, p); p += ver.length;
    hdr.writeUInt32LE(1, p); p += 4;
    hdr.writeUInt32LE(nameBuf.length, p); p += 4;
    nameBuf.copy(hdr, p); p += nameBuf.length;
    hdr.writeUInt32LE(999999, p); p += 4; // out-of-bounds offset
    hdr.writeUInt32LE(128, p);
    fs.writeFileSync(corruptPkgPath, hdr);

    const corruptManifest = parseSceneManifestFromPkg(corruptPkgPath, 'Night');
    assert.equal(corruptManifest.ok, true);
    assert.ok(Array.isArray(corruptManifest.particles));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('security helpers validate origins, constant-time session token, and slot names', () => {
  assert.equal(isAllowedOrigin(undefined), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:9222'), true);
  assert.equal(isAllowedOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedOrigin('vscode-file://vscode-app'), true);
  assert.equal(isAllowedOrigin('app://codex'), true);
  assert.equal(isAllowedOrigin('https://evil.example'), false);
  assert.equal(isAllowedOrigin('null'), false);

  assert.equal(isValidSessionToken(SESSION_TOKEN), true);
  assert.equal(isValidSessionToken('wrong-token'), false);
  assert.equal(isValidSessionToken(''), false);
  assert.equal(isValidSessionToken(undefined), false);

  assert.equal(isValidSlotName(''), true);
  assert.equal(isValidSlotName('AGY_BG_A'), true);
  assert.equal(isValidSlotName('bad" -control openWallpaper'), false);
  assert.equal(isValidSlotName('../escape'), false);
});

test('media HTTP handler enforces Origin allowlist, POST+token on mutating endpoints, and slot validation', async () => {
  const srv = http.createServer(createMediaRequestHandler());
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();

  try {
    // 1. Disallowed origin preflight and API request are rejected with 403
    const badOpt = await httpRequest(port, 'OPTIONS', '/api/we/list', { Origin: 'https://evil.example' });
    assert.equal(badOpt.statusCode, 403);
    assert.equal(badOpt.headers['access-control-allow-origin'], undefined);

    const badApi = await httpRequest(port, 'GET', '/api/we/list', { Origin: 'https://evil.example' });
    assert.equal(badApi.statusCode, 403);

    // 2. Allowed local origin receives echoed CORS header
    const okOpt = await httpRequest(port, 'OPTIONS', '/api/we/list', { Origin: 'http://127.0.0.1:9222' });
    assert.equal(okOpt.statusCode, 204);
    assert.equal(okOpt.headers['access-control-allow-origin'], 'http://127.0.0.1:9222');

    // 3. State-mutating endpoints reject GET and missing/invalid tokens
    const getActivate = await httpRequest(port, 'GET', '/api/we/activate-scene?id=123', { 'X-Agy-Token': SESSION_TOKEN });
    assert.equal(getActivate.statusCode, 403);

    const noTokActivate = await httpRequest(port, 'POST', '/api/we/activate-scene?id=123');
    assert.equal(noTokActivate.statusCode, 403);

    const getVol = await httpRequest(port, 'GET', '/api/we/set-volume?volume=50', { 'X-Agy-Token': SESSION_TOKEN });
    assert.equal(getVol.statusCode, 403);

    const noTokVol = await httpRequest(port, 'POST', '/api/we/set-volume?volume=50');
    assert.equal(noTokVol.statusCode, 403);

    const noTokKill = await httpRequest(port, 'POST', '/api/theme/kill?mode=session');
    assert.equal(noTokKill.statusCode, 403);

    // 4. Authenticated activate-scene still rejects invalid slot (CLI arg injection)
    const badSlot = await httpRequest(
      port,
      'POST',
      `/api/we/activate-scene?id=12345&slot=${encodeURIComponent('x" -control evil')}`,
      { 'X-Agy-Token': SESSION_TOKEN }
    );
    assert.equal(badSlot.statusCode, 400);
  } finally {
    await new Promise((resolve) => {
      srv.close(resolve);
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
    });
  }
});

test('activate_we_scene.py rejects invalid scene id and slot injection on Windows', { skip: process.platform !== 'win32' }, () => {
  const scriptPath = path.resolve('scripts', 'activate_we_scene.py');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy_py_test_'));
  try {
    const outBadId = execFileSync('python', [scriptPath, tmpDir, '..\\escape'], { encoding: 'utf8', windowsHide: true });
    const resBadId = JSON.parse(outBadId.trim());
    assert.equal(resBadId.ok, false);
    assert.match(resBadId.error, /Invalid scene id/i);

    const outBadSlot = execFileSync('python', [scriptPath, tmpDir, '12345', '', '0', 'AGY" -control x'], { encoding: 'utf8', windowsHide: true });
    const resBadSlot = JSON.parse(outBadSlot.trim());
    assert.equal(resBadSlot.ok, false);
    assert.match(resBadSlot.error, /Invalid slot/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
