'use strict';

const fs = require('fs');

function parseImageDimensionsFromSlice(slice, mime) {
    try {
        if (mime === 'image/png' && slice.length >= 24) {
            const w = slice.readUInt32BE(16);
            const h = slice.readUInt32BE(20);
            if (w >= 64 && w <= 16384 && h >= 64 && h <= 16384) return { width: w, height: h };
        }
        if (mime === 'image/jpeg' && slice.length > 16) {
            let i = 2;
            while (i + 9 < slice.length) {
                if (slice[i] !== 0xff) {
                    i++;
                    continue;
                }
                const marker = slice[i + 1];
                if (marker === 0xff) {
                    i++;
                    continue;
                }
                if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
                    const h = slice.readUInt16BE(i + 5);
                    const w = slice.readUInt16BE(i + 7);
                    if (w >= 64 && w <= 16384 && h >= 64 && h <= 16384) return { width: w, height: h };
                    break;
                }
                if (marker === 0xd8 || marker === 0xd9) break;
                const segLen = slice.readUInt16BE(i + 2);
                if (segLen < 2) break;
                i += 2 + segLen;
            }
        }
    } catch (_) {}
    return null;
}

function inspectScenePkg(pkgPath) {
    let fd = null;
    try {
        const stat = fs.statSync(pkgPath);
        if (!stat.isFile() || stat.size < 64) return null;
        fd = fs.openSync(pkgPath, 'r');
        const hdrBuf = Buffer.alloc(Math.min(65536, stat.size));
        const hdrRead = fs.readSync(fd, hdrBuf, 0, hdrBuf.length, 0);
        if (hdrRead < 16) return null;

        let pos = 0;
        const verLen = hdrBuf.readUInt32LE(pos);
        pos += 4;
        if (verLen > 64 || pos + verLen + 4 > hdrRead) return null;
        pos += verLen;
        const entryCount = hdrBuf.readUInt32LE(pos);
        pos += 4;
        if (entryCount > 5000) return null;

        const entries = [];
        let hasPuppetWarp = false;
        for (let i = 0; i < entryCount; i++) {
            if (pos + 4 > hdrRead) return null;
            const nameLen = hdrBuf.readUInt32LE(pos);
            pos += 4;
            if (nameLen > 512 || pos + nameLen + 8 > hdrRead) return null;
            const name = hdrBuf.toString('utf8', pos, pos + nameLen);
            pos += nameLen;
            const ofs = hdrBuf.readUInt32LE(pos);
            const sz = hdrBuf.readUInt32LE(pos + 4);
            pos += 8;
            if (name.endsWith('.mdl') || name.includes('puppet')) hasPuppetWarp = true;
            entries.push({ name, ofs, sz });
        }

        const dataBase = pos;
        let sceneDims = null;
        try {
            const sjEntry = entries.find((e) => e.name === 'scene.json');
            if (sjEntry && sjEntry.sz > 10 && sjEntry.sz < 524288 && dataBase + sjEntry.ofs + sjEntry.sz <= stat.size) {
                const sjHead = Buffer.alloc(Math.min(4096, sjEntry.sz));
                const sr = fs.readSync(fd, sjHead, 0, sjHead.length, dataBase + sjEntry.ofs);
                const sjStr = sjHead.toString('utf8', 0, sr);
                const mProj = sjStr.match(/"orthogonalprojection"\s*:\s*\{[^}]*"height"\s*:\s*(\d+)[^}]*"width"\s*:\s*(\d+)/)
                    || sjStr.match(/"orthogonalprojection"\s*:\s*\{[^}]*"width"\s*:\s*(\d+)[^}]*"height"\s*:\s*(\d+)/);
                if (mProj) {
                    const matchedBlock = mProj[0];
                    const isHeightFirst = matchedBlock.indexOf('"height"') < matchedBlock.indexOf('"width"');
                    const h = Number(isHeightFirst ? mProj[1] : mProj[2]);
                    const w = Number(isHeightFirst ? mProj[2] : mProj[1]);
                    if (w >= 640 && h >= 480) sceneDims = { width: w, height: h };
                }
            }
        } catch (_) {}

        entries.sort((a, b) => b.sz - a.sz);
        const peekBuf = Buffer.alloc(16384);
        const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const jpgMagic = Buffer.from([0xff, 0xd8, 0xff]);
        const ftypMagic = Buffer.from('ftyp', 'ascii');

        for (const e of entries.slice(0, 12)) {
            if (e.sz < 25000) continue;
            const absStart = dataBase + e.ofs;
            if (absStart >= stat.size) continue;
            const toRead = Math.min(peekBuf.length, e.sz, stat.size - absStart);
            const r = fs.readSync(fd, peekBuf, 0, toRead, absStart);
            const slice = peekBuf.subarray(0, r);

            const ftypIdx = slice.indexOf(ftypMagic);
            if (ftypIdx >= 4 && ftypIdx < 256) {
                const startOfs = absStart + ftypIdx - 4;
                const len = Math.min(e.sz - (ftypIdx - 4), stat.size - startOfs);
                return { mediaKind: 'video', mime: 'video/mp4', offset: startOfs, length: len, dims: sceneDims, hasPuppetWarp };
            }

            const pngIdx = slice.indexOf(pngMagic);
            if (pngIdx !== -1) {
                const startOfs = absStart + pngIdx;
                const len = Math.min(e.sz - pngIdx, stat.size - startOfs);
                const dims = sceneDims || parseImageDimensionsFromSlice(slice.subarray(pngIdx), 'image/png');
                return { mediaKind: 'image', mime: 'image/png', offset: startOfs, length: len, dims, hasPuppetWarp };
            }

            const jpgIdx = slice.indexOf(jpgMagic);
            if (jpgIdx !== -1) {
                const startOfs = absStart + jpgIdx;
                const len = Math.min(e.sz - jpgIdx, stat.size - startOfs);
                const dims = sceneDims || parseImageDimensionsFromSlice(slice.subarray(jpgIdx), 'image/jpeg');
                return { mediaKind: 'image', mime: 'image/jpeg', offset: startOfs, length: len, dims, hasPuppetWarp };
            }
        }
        return null;
    } catch (_) {
        return null;
    } finally {
        if (fd !== null) {
            try {
                fs.closeSync(fd);
            } catch (_) {}
        }
    }
}

function parseSceneManifestFromPkg(pkgPath, fallbackTitle = '') {
    let fd = null;
    const manifest = {
        ok: true,
        parallax: 1.0,
        windStrength: 0.45,
        waterStrength: 0.0,
        shimmerStrength: 0.35,
        particles: [],
    };
    try {
        const stat = fs.statSync(pkgPath);
        if (!stat.isFile() || stat.size < 64) return manifest;
        fd = fs.openSync(pkgPath, 'r');
        const hdrBuf = Buffer.alloc(Math.min(65536, stat.size));
        const hdrRead = fs.readSync(fd, hdrBuf, 0, hdrBuf.length, 0);
        if (hdrRead < 16) return manifest;

        let pos = 0;
        const verLen = hdrBuf.readUInt32LE(pos);
        pos += 4;
        if (verLen > 64 || pos + verLen + 4 > hdrRead) return manifest;
        pos += verLen;
        const entryCount = hdrBuf.readUInt32LE(pos);
        pos += 4;
        if (entryCount > 5000) return manifest;

        const entries = [];
        for (let i = 0; i < entryCount; i++) {
            if (pos + 4 > hdrRead) break;
            const nameLen = hdrBuf.readUInt32LE(pos);
            pos += 4;
            if (nameLen > 512 || pos + nameLen + 8 > hdrRead) break;
            const name = hdrBuf.toString('utf8', pos, pos + nameLen);
            pos += nameLen;
            const ofs = hdrBuf.readUInt32LE(pos);
            const sz = hdrBuf.readUInt32LE(pos + 4);
            pos += 8;
            entries.push({ name, ofs, sz });
        }
        const dataBase = pos;
        const sjEntry = entries.find((e) => e.name === 'scene.json');
        if (!sjEntry || sjEntry.sz <= 0 || sjEntry.sz > 5 * 1024 * 1024) return manifest;
        if (dataBase + sjEntry.ofs < 0 || dataBase + sjEntry.ofs + sjEntry.sz > stat.size) return manifest;

        const sjBuf = Buffer.alloc(sjEntry.sz);
        const bytesRead = fs.readSync(fd, sjBuf, 0, sjEntry.sz, dataBase + sjEntry.ofs);
        if (bytesRead <= 0) return manifest;
        const sj = JSON.parse(sjBuf.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, ''));

        let windHits = 0;
        let waterHits = 0;
        let shimmerHits = 0;
        const pSet = new Set();

        const objs = Array.isArray(sj.objects) ? sj.objects : [];
        const allText = `${fallbackTitle} ${objs.map((o) => `${o.name || ''} ${o.particle || ''}`).join(' ')}`.toLowerCase();

        for (const o of objs) {
            const effs = Array.isArray(o.effects) ? o.effects : [];
            for (const ef of effs) {
                const efName = `${ef.file || ''} ${ef.name || ''}`.toLowerCase();
                if (/foliage|sway|shake|wind|hair|cloth/.test(efName)) windHits++;
                if (/water|wave|ripple|flow|ocean|river|lake|sea/.test(efName)) waterHits++;
                if (/shimmer|shine|pulse|glow|bloom|light|bokeh|ray/.test(efName)) shimmerHits++;
            }
            if (o.particle || o.name) {
                const pName = `${o.name || ''} ${o.particle || ''}`.toLowerCase();
                if (/ember|spark|fire|ash|火|烬/.test(pName)) pSet.add('ember');
                if (/snow|winter|ice|雪/.test(pName)) pSet.add('snow');
                if (/rain|storm|drop|雨/.test(pName)) pSet.add('rain');
                if (/leaf|leaves|petal|flower|sakura|cherry|blossom|樱|叶|花/.test(pName)) pSet.add('petal');
                if (/star|blink|shoot|meteor|cosmic|night|星/.test(pName)) pSet.add('star');
                if (/shaft|ray|sun|beam|光|阳/.test(pName)) pSet.add('lightshaft');
                if (/dust|mote|fog|mist|cloud|smoke|尘|雾|云/.test(pName)) pSet.add('dust');
            }
        }

        if (/forest|spring|tree|flower|wind|樱|春|林|花/.test(allText) && pSet.size === 0) {
            pSet.add('petal');
            pSet.add('lightshaft');
        }
        if (/night|star|cosmic|witcher|hole|dark|夜|星/.test(allText) && pSet.size === 0) {
            pSet.add('star');
            pSet.add('dust');
        }
        if (pSet.size === 0) {
            pSet.add('dust');
            pSet.add('star');
        }

        manifest.windStrength = Math.min(1.25, 0.35 + windHits * 0.18);
        manifest.waterStrength = waterHits > 0 ? Math.min(1.2, 0.32 + waterHits * 0.22) : 0.18;
        manifest.shimmerStrength = Math.min(1.2, 0.3 + shimmerHits * 0.2);
        manifest.particles = Array.from(pSet);
        return manifest;
    } catch (_) {
        manifest.particles = ['dust', 'star'];
        return manifest;
    } finally {
        if (fd !== null) {
            try {
                fs.closeSync(fd);
            } catch (_) {}
        }
    }
}

module.exports = {
    parseImageDimensionsFromSlice,
    inspectScenePkg,
    parseSceneManifestFromPkg,
};
