import { Worker } from "node:worker_threads";
import { ensureDecoder } from "./decoder.ts";
import { workerRpc } from "./worker-rpc.ts";
export async function audioWorker(onExit?: () => void, { lazyDecoder = false } = {}) {
  const worker = new Worker(new URL("./audio-worker.ts", import.meta.url), {
    workerData: lazyDecoder ? null : await ensureDecoder(),
  });
  const { request } = workerRpc(worker, onExit);
  return {
    request,
    close: () => worker.terminate(),
  };
}
