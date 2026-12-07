import fs from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { loadWemDecoder } from "./wem-decoder.js";
import { encodeFlac } from "./flac-encoder.js";
import { readRecording } from "./archive.js";
import { ensureDecoder } from "./decoder.js";
let decoder;
parentPort.on("message", async ({ id, bytes, original, target, archive, entry, passthrough }) => {
  try {
    const input = archive ? readRecording(archive, entry) : bytes ?? fs.readFileSync(original);
    let wav;
    if (passthrough) wav = Uint8Array.from(input);
    else {
      decoder ??= Promise.resolve(workerData ?? ensureDecoder()).then(loadWemDecoder).catch(error => {
        decoder = null;
        throw error;
      });
      wav = (await decoder)(input);
    }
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
      error: (original ?? "WEM") + ": " + (e?.message ?? String(e)),
    });
  }
});
