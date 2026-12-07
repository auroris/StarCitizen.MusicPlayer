import fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { loadWemDecoder } from "./wem-decoder.js";
import { encodeFlac } from "./flac-encoder.js";
import { readRecording } from "./archive.js";
import { ensureDecoder } from "./decoder.js";
import { handleJob } from "./audio-job.js";
let decoder;
// The decoder loads on first use; a failed load is retried by the next job.
function decode(input) {
  decoder ??= Promise.resolve(workerData ?? ensureDecoder()).then(loadWemDecoder).catch(error => {
    decoder = null;
    throw error;
  });
  return decoder.then((wemDecoder) => wemDecoder(input));
}
const deps = {
  readRecording,
  readFile: (file) => fs.readFileSync(file),
  writeFile: (file, data) => fs.writeFileSync(file, data),
  decode,
  encodeFlac,
  post: (...message) => parentPort.postMessage(...message),
};
parentPort.on("message", (job) => handleJob(job, deps));
