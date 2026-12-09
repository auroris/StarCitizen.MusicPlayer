import { archiveClient } from "./archive-client.js";

// The two ways the web player runs, beside the desktop app's and the CLI's.
// The page asks for one at start
// (webHost) and nothing else asks which browser it is in. Both share the
// archive worker, its reads and browser/archive-session.js; they differ only
// in how the archive is had:
//
//   connect(report)   the archive worker's client
//   fingerprint(file, entries)  a promise of the fingerprint of the music
//                     where an index's `entries` say it is in the file
//                     (extractor/music-fingerprint.js), made by a worker of
//                     its own (music-worker.js), for the background check
//   pick()            a promise of the File the person picks with the
//                     browser's file picker, which gives a handle that can be
//                     kept, or null if they call it off; `pick` is null where
//                     there is no such picker, and the page's file input is
//                     used instead
//   handle(file)      what to keep with the install to reopen the file on a
//                     later visit, or undefined
//   reopen(kept, ask) a promise of the File a kept handle opens, or null when
//                     there is none, it is gone, or reading it is not allowed.
//                     `ask` (from a click) may ask for leave to read it; without
//                     it, only a file already allowed is opened.
//
// Whether a file can be kept is told by showOpenFilePicker, which only
// Chromium has.
export function webHost(scope = globalThis) {
  const keeps = typeof scope.showOpenFilePicker === "function";
  // The handle each picked File came from, for handle(file).
  const handles = new WeakMap();
  return {
    name: keeps ? "chromium" : "web",
    connect(report) {
      return archiveClient(new scope.Worker(new URL("./archive-worker.js", import.meta.url)), report);
    },
    fingerprint(file, entries) {
      const worker = new scope.Worker(new URL("./music-worker.js", import.meta.url));
      return new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) =>
          data?.fingerprint ? resolve(data.fingerprint) : reject(Error(data?.error ?? "No fingerprint"));
        worker.onerror = () => reject(Error("The music check worker stopped"));
        worker.postMessage({ file, entries });
      }).finally(() => worker.terminate());
    },
    // Null where there is no picker that keeps a handle: the page's file
    // input is then the way.
    pick: keeps
      ? async () => {
          let handle;
          try {
            [handle] = await scope.showOpenFilePicker({
              types: [{ description: "Star Citizen archive", accept: { "application/octet-stream": [".p4k"] } }],
            });
          } catch (error) {
            // Called off by the person: nothing to open.
            if (error?.name === "AbortError") return null;
            throw error;
          }
          const file = await handle.getFile();
          handles.set(file, handle);
          return file;
        }
      : null,
    handle: (file) => handles.get(file),
    async reopen(kept, ask = false) {
      if (!keeps || typeof kept?.getFile !== "function") return null;
      try {
        let allowed = await kept.queryPermission?.({ mode: "read" });
        if (allowed !== "granted" && ask) allowed = await kept.requestPermission?.({ mode: "read" });
        if (allowed !== "granted") return null;
        const file = await kept.getFile();
        handles.set(file, kept);
        return file;
      } catch {
        // Moved, deleted, or no longer allowed: picked anew.
        return null;
      }
    },
  };
}
