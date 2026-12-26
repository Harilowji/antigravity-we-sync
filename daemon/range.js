'use strict';

const fs = require('fs');
const path = require('path');

function isPathWithin(baseDir, targetPath) {
    const rel = path.relative(baseDir, targetPath);
    if (rel === '') return true;
    return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isSafeSubPath(baseDir, candidatePath) {
    if (typeof baseDir !== 'string' || typeof candidatePath !== 'string') return false;
    if (!baseDir.trim() || !candidatePath.trim()) return false;
    if (baseDir.includes('\0') || candidatePath.includes('\0')) return false;

    const resolvedBase = path.resolve(baseDir);
    const resolvedCandidate = path.resolve(candidatePath);
    if (!isPathWithin(resolvedBase, resolvedCandidate)) return false;

    try {
        if (fs.existsSync(resolvedCandidate)) {
            const realBase = fs.realpathSync(resolvedBase);
            const realCandidate = fs.realpathSync(resolvedCandidate);
            if (!isPathWithin(realBase, realCandidate)) return false;
        }
    } catch (_) {
        return false;
    }

    return true;
}

function parseByteRange(rangeHeader, total) {
    if (!rangeHeader) return null;
    if (!Number.isSafeInteger(total) || total <= 0) return { invalid: true };
    const match = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/i);
    if (!match || (match[1] === '' && match[2] === '')) {
        return { invalid: true };
    }
    let start;
    let end;
    if (match[1] === '') {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) return { invalid: true };
        start = Math.max(0, total - suffix);
        end = total - 1;
    } else {
        start = Number(match[1]);
        const parsedEnd = match[2] !== '' ? Number(match[2]) : total - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(parsedEnd) || start < 0 || start >= total || start > parsedEnd) {
            return { invalid: true };
        }
        end = Math.min(parsedEnd, total - 1);
    }
    return { invalid: false, start, end };
}

module.exports = {
    isSafeSubPath,
    parseByteRange,
};
