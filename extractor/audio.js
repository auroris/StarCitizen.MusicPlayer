import { Worker } from "node:worker_threads";
import { ensureDecoder } from "./decoder.js";
import { workerRpc } from "./worker-rpc.js";
export async function audioWorker(onExit, { lazyDecoder = false } = {}) {
  const worker = new Worker(new URL("./audio-worker.js", import.meta.url), {
    workerData: lazyDecoder ? null : await ensureDecoder(),
  });
  const { request } = workerRpc(worker, onExit);
  return {
    request,
    close: () => worker.terminate(),
  };
}
