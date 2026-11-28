import fs from 'node:fs';

export const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

function parseRange(rangeHeader, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader || '').trim());
  if (!match) return null;
  const hasStart = match[1] !== '';
  const hasEnd = match[2] !== '';
  if (!hasStart && !hasEnd) return null;
  let start = hasStart ? Number.parseInt(match[1], 10) : size - Number.parseInt(match[2], 10);
  let end = hasEnd ? Number.parseInt(match[2], 10) : size - 1;
  if (!hasStart) end = size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  start = Math.max(0, start);
  end = Math.min(end, size - 1);
  if (start > end) return { invalid: true };
  return { start, end };
}

const BASE_HEADERS = {
  'Accept-Ranges': 'bytes',
  'Cache-Control': 'private, max-age=3600',
  'Content-Type': 'video/mp4'
};

export function streamFile(req, res, filePath) {
  const stat = fs.statSync(filePath);
  const range = parseRange(req.headers.range, stat.size);
  if (range?.invalid) {
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
    return res.end();
  }
  if (range) {
    res.writeHead(206, {
      ...BASE_HEADERS,
      'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
      'Content-Length': range.end - range.start + 1
    });
    return fs.createReadStream(filePath, { start: range.start, end: range.end }).pipe(res);
  }
  res.writeHead(200, { ...BASE_HEADERS, 'Content-Length': stat.size });
  return fs.createReadStream(filePath).pipe(res);
}

export function streamBuffer(req, res, buffer) {
  const size = buffer.length;
  const range = parseRange(req.headers.range, size);
  if (range?.invalid) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    return res.end();
  }
  if (range) {
    res.writeHead(206, {
      ...BASE_HEADERS,
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'Content-Length': range.end - range.start + 1
    });
    return res.end(buffer.subarray(range.start, range.end + 1));
  }
  res.writeHead(200, { ...BASE_HEADERS, 'Content-Length': size });
  return res.end(buffer);
}
