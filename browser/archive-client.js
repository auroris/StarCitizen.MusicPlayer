import { workerRpc } from "../extractor/worker-rpc.js";

// The page's side of browser/archive-worker.js: call(method, value) resolves
// with the worker's { id, result } reply. Progress messages go to report;
// a reply for no pending call is ignored. A worker that fails stops for good:
// every pending and later call rejects, and the worker is terminated.
export function archiveClient(worker, report) {
  const stopped = Error("The archive worker stopped. Reopen the archive to try again.");
  const rpc = workerRpc({
    on(type, listener) {
      if (type === "message")
        worker.onmessage = ({ data }) => (data?.progress ? report(data.progress) : listener(data));
      if (type === "error") worker.onerror = worker.onmessageerror = () => listener(stopped);
    },
    postMessage: (message) => worker.postMessage(message),
  }, () => worker.terminate(), ({ result }) => result);
  return {
    close: () => worker.terminate(),
    call: (method, value) => rpc.request({ method, value }),
  };
}
