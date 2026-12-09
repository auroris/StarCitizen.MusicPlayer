// A recording that is a file on a web server, read by byte range: the same
// { size, read(start, length) } as one read out of the game's archive (see
// vgmstream.ts). `size` is the file's length, which the catalog records.
// A server that ignores the range and sends the whole file is read from that
// one answer from then on.
export function httpRecording(url: string, size: number, fetch = globalThis.fetch) {
  let all: Uint8Array | null = null;
  return {
    size,
    async read(start: number, length: number) {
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

// httpRecording(url, size) for the `limit` files read last, kept across
// requests: a server that ignores ranges then sends each file once, not once
// a piece. Only those few whole answers are held. A length that is not given
// is asked for (httpSize) once; a file whose length could not be had is
// asked for again next time.
export function httpRecordings(limit = 2, fetch = globalThis.fetch) {
  const known = new Map<string, Promise<ReturnType<typeof httpRecording>>>(); // url and size → Promise of its httpRecording
  return (url: string, size?: number) => {
    const key = url + "|" + (size ?? "");
    let recording = known.get(key);
    known.delete(key);
    if (!recording) {
      recording = size != null ? Promise.resolve(httpRecording(url, size, fetch)) : httpSize(url, fetch).then((n) => httpRecording(url, n, fetch));
      recording.catch(() => known.get(key) === recording && known.delete(key));
    }
    known.set(key, recording);
    if (known.size > limit) known.delete(known.keys().next().value!);
    return recording;
  };
}

// The length of a file whose catalog does not say.
export async function httpSize(url: string, fetch = globalThis.fetch) {
  const response = await fetch(url, { method: "HEAD" });
  const size = Number(response.headers.get("Content-Length"));
  if (!response.ok || !Number.isSafeInteger(size) || size <= 0) throw Error("Missing audio: " + url);
  return size;
}
