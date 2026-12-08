// The archive worker's helper: reads a stretch of the picked file and hashes
// it, on a thread of its own. The browser's SHA-256 (crypto.subtle.digest)
// holds the thread that asks for it until it is done, at least in Chromium
// (test/perf/digest-overlap.js), so the archive worker has it made here and
// goes on parsing and indexing meanwhile. Reading the stretch here, not
// sending it, costs the worker nothing: a copy made there and sent took
// longer than the hash it saved.
//
// The page starts it beside the archive worker and joins the two with a
// MessageChannel, whose port arrives here first as { port }. A helper the
// archive worker started itself would not do: its start waits on the archive
// worker's thread, which may by then be busy for most of a second.
//
//   port: { id, file, start, length }  → { id, hash, times }, or { id, error }
//
// `hash` is an ArrayBuffer; `times` says how long the read and the digest
// took ({ read, digest } in ms), for the profile.
const reader = new FileReaderSync();
self.onmessage = ({ data: { port } }) => {
  port.onmessage = async ({ data: { id, file, start, length } }) => {
    try {
      const from = performance.now();
      const bytes = reader.readAsArrayBuffer(file.slice(start, start + length));
      if (bytes.byteLength !== length) throw Error("Incomplete archive read");
      const read = performance.now();
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      port.postMessage({ id, hash, times: { read: read - from, digest: performance.now() - read } }, [hash]);
    } catch (error) {
      port.postMessage({ id, error: error?.message ?? String(error) });
    }
  };
};
