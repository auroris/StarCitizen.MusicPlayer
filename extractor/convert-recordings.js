import fs from "node:fs";
import path from "node:path";
import { audioWorker } from "./audio.js";
export async function convertRecordings(
  out,
  recordings,
  media,
  difference,
  report,
  { keepResearch = false, startWorker = audioWorker } = {},
) {
  fs.mkdirSync(path.join(out, "audio"), { recursive: true });
  const jobs = recordings.entries();
  let failure,
    completed = 0;
  async function convert() {
    let worker;
    try {
      worker = await startWorker();
      for (const [id, info] of jobs) {
        if (failure) return;
        const original = "original/" + id + ".wem",
          audio = "audio/" + id + (info.channels <= 2 ? ".flac" : ".wav");
        await worker.request({
          original: path.join(out, original),
          target: path.join(out, audio),
        });
        if (!keepResearch) fs.unlinkSync(path.join(out, original));
        media[id] = {
          ...media[id],
          samples: info.samples,
          ...(keepResearch && { original }),
          encoding: info.encoding ?? "Custom Vorbis",
          channelLayout: info.channelLayout,
          source: info.file,
          liveDiff: difference(info.file),
          audio,
        };
        if (++completed % 50 === 0 || completed === recordings.size)
          report({
            step: "finish_audio",
            done: completed,
            total: recordings.size,
          });
      }
    } catch (e) {
      failure ??= e;
    } finally {
      await worker?.close();
    }
  }
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(4, recordings.size) }, convert),
  );
  if (failure) throw failure;
  const rejected = workers.find((result) => result.status === "rejected");
  if (rejected) throw rejected.reason;
  if (!keepResearch && recordings.size) fs.rmdirSync(path.join(out, "original"));
}
