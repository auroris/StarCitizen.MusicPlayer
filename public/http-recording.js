// A recording that is a file on a web server, read by byte range: the same
// { size, read(start, length) } as one read out of the game's archive (see
// vgmstream.js). `size` is the file's length, which the catalog records.
// A server that ignores the range and sends the whole file is read from that
// one answer from then on.
export function httpRecording(url, size, fetch = globalThis.fetch) {
  let all = null;
  return {
    size,
    async read(start, length) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || start + length > size)
        throw Error("Invalid recording range");
      if (all) return all.subarray(start, start + length);
      if (!length) return new Uint8Array(0);
      const response = await fetch(url, { headers: { Range: "bytes=" + start + "-" + (start + length - 1) } });
      if (!response.ok) throw Error("Missing audio: " + url);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (response.status === 206) {
        if (bytes.length !== length) throw Error("Incomplete audio: " + url);
        return bytes;
      }
      if (bytes.length < start + length) throw Error("Incomplete audio: " + url);
      all = bytes;
      return all.subarray(start, start + length);
    },
  };
}

// The length of a file whose catalog does not say.
export async function httpSize(url, fetch = globalThis.fetch) {
  const response = await fetch(url, { method: "HEAD" });
  const size = Number(response.headers.get("Content-Length"));
  if (!response.ok || !Number.isSafeInteger(size) || size <= 0) throw Error("Missing audio: " + url);
  return size;
}
