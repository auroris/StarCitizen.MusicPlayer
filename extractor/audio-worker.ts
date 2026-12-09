import type { AudioDependencies } from "./audio-job.ts";

import { parentPort, workerData } from "node:worker_threads";
import { loadWemDecoder } from "./wem-decoder.ts";
import { openRecording } from "./archive.ts";
import { ensureDecoder } from "./decoder.ts";
import { handleJob } from "./audio-job.ts";
import { lazy } from "./lazy.ts";
const port = parentPort;
if (!port) throw Error("The audio worker requires a parent port");
const deps: AudioDependencies = {
  // The archive is this worker's source of bytes: read where the entry lies.
  open: openRecording,
  // The decoder loads on first use; a failed load is retried by the next job.
  decoder: lazy(async () => loadWemDecoder(workerData ?? (await ensureDecoder()))),
  post: (...message) => port.postMessage(...message),
};
port.on("message", (job) => handleJob(job, deps));
