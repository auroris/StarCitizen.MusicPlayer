// Malformed and multipart headers fall back to the full response.
function byteRange(header: string | null | undefined, length: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header ?? "");
  if (!match || !(match[1] || match[2])) return null;
  const first = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const last = match[1] && match[2] ? Number(match[2]) : Infinity;
  if (last < first) return null;
  if (first >= length) return { status: 416 as const, headers: { "Content-Range": "bytes */" + length } };
  const end = Math.min(last, length - 1);
  return { start: first, end, status: 206 as const, headers: { "Content-Range": "bytes " + first + "-" + end + "/" + length } };
}
export { byteRange };
