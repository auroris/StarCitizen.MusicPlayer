import fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { loadWemDecoder } from "./wem-decoder.js";
import { encodeFlac } from "./flac-encoder.js";
const decode = await loadWemDecoder(workerData);
parentPort.on("message", async ({ id, bytes, original, target }) => {
  try {
    const wav = decode(bytes ?? fs.readFileSync(original));
    if (!target) {
      parentPort.postMessage({ id, wav }, [wav.buffer]);
      return;
    }
    if (target.endsWith(".flac")) {
      fs.writeFileSync(target, await encodeFlac(wav));
    } else fs.writeFileSync(target, wav);
    parentPort.postMessage({ id });
  } catch (e) {
    parentPort.postMessage({
      id,
      error: (original ?? "WEM") + ": " + e.message,
    });
  }
});
