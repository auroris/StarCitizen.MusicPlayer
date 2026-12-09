// Malformed and multipart headers fall back to the full response.
function byteRange(header, length) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header ?? "");
  if (!match || !(match[1] || match[2])) return null;
  const first = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const last = match[1] && match[2] ? Number(match[2]) : Infinity;
  if (last < first) return null;
  if (first >= length) return { status: 416, headers: { "Content-Range": "bytes */" + length } };
  const end = Math.min(last, length - 1);
  return { start: first, end, status: 206, headers: { "Content-Range": "bytes " + first + "-" + end + "/" + length } };
}
module.exports = { byteRange };
