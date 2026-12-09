// The directory's hash, made in the background (browser/directory-check.js):
// reads a stretch of the picked file and hashes it, on a thread of its own,
// so that neither the page nor the archive worker waits for it. Started for
// one hash and let go after it.
//
//   { file, start, length }  → { hash } (hex), or { error }
const reader = new FileReaderSync();
self.onmessage = async ({ data: { file, start, length } }) => {
  try {
    const bytes = reader.readAsArrayBuffer(file.slice(start, start + length));
    if (bytes.byteLength !== length) throw Error("Incomplete archive read");
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    postMessage({ hash: Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") });
  } catch (error) {
    postMessage({ error: error?.message ?? String(error) });
  }
};
