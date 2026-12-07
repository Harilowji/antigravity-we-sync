import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isSafeSubPath, parseByteRange } = require('../daemon/range.js');
const { inspectScenePkg, parseSceneManifestFromPkg } = require('../daemon/pkg_parser.js');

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

test('isSafeSubPath blocks sibling prefix collisions and parent traversal', () => {
  const base = path.resolve('workshop/123');
  assert.equal(isSafeSubPath(base, path.join(base, 'preview.jpg')), true);
  assert.equal(isSafeSubPath(base, base), true);
  assert.equal(isSafeSubPath(base, path.resolve('workshop/1234/secret.txt')), false);
  assert.equal(isSafeSubPath(base, path.join(base, '..', '1234', 'video.mp4')), false);
});

test('parseByteRange handles valid, suffix, and out-of-bounds ranges', () => {
  assert.deepEqual(parseByteRange('bytes=0-9', 100), { invalid: false, start: 0, end: 9 });
  assert.deepEqual(parseByteRange('bytes=-20', 100), { invalid: false, start: 80, end: 99 });
  assert.deepEqual(parseByteRange('bytes=150-200', 100), { invalid: true });
});

test('inspectScenePkg and parseSceneManifestFromPkg parse PKG headers safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy_pkg_'));
  try {
    const pkgPath = path.join(tmpDir, 'scene.pkg');
    const sceneJson = Buffer.from(JSON.stringify({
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
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
