import { parentPort, workerData } from "node:worker_threads";
import { loadWemDecoder } from "./wem-decoder.js";
import { openRecording } from "./archive.js";
import { ensureDecoder } from "./decoder.js";
import { handleJob } from "./audio-job.js";
let decoder;
const deps = {
  // The archive is this worker's source of bytes: read where the entry lies.
  open: openRecording,
  // The decoder loads on first use; a failed load is retried by the next job.
  decoder: () =>
    (decoder ??= Promise.resolve(workerData ?? ensureDecoder()).then(loadWemDecoder).catch(error => {
      decoder = null;
      throw error;
    })),
  post: (...message) => parentPort.postMessage(...message),
};
parentPort.on("message", (job) => handleJob(job, deps));
