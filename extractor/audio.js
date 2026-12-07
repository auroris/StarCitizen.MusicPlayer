import { Worker } from "node:worker_threads";
import { ensureDecoder } from "./decoder.js";
export async function audioWorker(onExit, { lazyDecoder = false } = {}) {
  const worker = new Worker(new URL("./audio-worker.js", import.meta.url), {
    workerData: lazyDecoder ? null : await ensureDecoder(),
  });
  const requests = new Map();
  let next = 0,
    failure;
  function fail(error) {
    if (failure) return;
    failure = error;
    onExit?.();
    for (const { reject } of requests.values()) reject(failure);
    requests.clear();
  }
  worker.on("error", fail);
  worker.on("exit", (code) => {
    fail(Error("Audio worker exited (" + code + ")"));
  });
  worker.on("message", ({ id, wav, error }) => {
    const request = requests.get(id);
    if (!request) return;
    requests.delete(id);
    if (error) request.reject(Error(error));
    else request.resolve(wav);
  });
  return {
    request(job, transfer) {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const id = ++next;
        requests.set(id, { resolve, reject });
        try {
          worker.postMessage({ id, ...job }, transfer);
        } catch (error) {
          requests.delete(id);
          reject(error);
        }
      });
    },
    close: () => worker.terminate(),
  };
}
