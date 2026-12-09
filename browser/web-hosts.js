import { archiveClient } from "./archive-client.js";

// The two ways the web player runs, beside the desktop app's and the CLI's
// (docs/loader-design.md, "The pipeline"). The page asks for one at start
// (webHost) and nothing else asks which browser it is in. Both share the
// archive worker, its reads and browser/archive-session.js; they differ in
// how the archive is had and in who hashes its directory:
//
//   connect(report)   the archive worker's client, with the hash helper
//                     beside it or not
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
// Choices by capability where there is one: showOpenFilePicker says whether
// a file can be kept. The hash helper goes by engine, since nothing says
// whether a digest holds its thread: only in Chromium (navigator.userAgentData
// is Chromium's alone) does it, so only there does a helper read and hash the
// directory while the archive worker parses. Elsewhere the archive worker
// reads it once and hashes it itself, parsing meanwhile; in Firefox two
// workers reading the directory at once take as long as reading it twice.
export function webHost(scope = globalThis) {
  const keeps = typeof scope.showOpenFilePicker === "function";
  const helped = Boolean(scope.navigator?.userAgentData);
  // The handle each picked File came from, for handle(file).
  const handles = new WeakMap();
  return {
    name: helped ? "chromium" : "web",
    connect(report) {
      const worker = new scope.Worker(new URL("./archive-worker.js", import.meta.url));
      const client = archiveClient(worker, report);
      if (!helped) return client;
      const helper = new scope.Worker(new URL("./hash-worker.js", import.meta.url)),
        { port1, port2 } = new scope.MessageChannel();
      helper.postMessage({ port: port2 }, [port2]);
      worker.postMessage({ helper: port1 }, [port1]);
      return { ...client, close: () => (helper.terminate(), client.close()) };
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
