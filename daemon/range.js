'use strict';

const path = require('path');

function isSafeSubPath(baseDir, candidatePath) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedCandidate = path.resolve(candidatePath);
    return resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(resolvedBase + path.sep);
}

function parseByteRange(rangeHeader, total) {
    if (!rangeHeader || total <= 0) return null;
    const match = String(rangeHeader).match(/^bytes=(\d*)-(\d*)$/i);
    if (!match || (match[1] === '' && match[2] === '')) {
        return { invalid: true };
    }
    let start;
    let end;
    if (match[1] === '') {
        const suffix = parseInt(match[2], 10);
        if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
        start = Math.max(0, total - suffix);
        end = total - 1;
    } else {
        start = parseInt(match[1], 10);
        end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
        return { invalid: true };
    }
    return { invalid: false, start, end };
}

module.exports = {
    isSafeSubPath,
    parseByteRange,
};
