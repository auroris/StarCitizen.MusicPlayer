// Audio for an exported catalog whose recordings are the game's .wem files,
// served as static files: a few workers (public/wem-worker.js) fetch byte
// ranges of them and decode, so playback reads a piece at a time over HTTP
// and the server only has to serve files.
import { fetchRecording, setLocalRecordingReader, setPieceReader } from "./recording-source.js";

const aborted = () => new DOMException("Aborted", "AbortError");

// `size` workers, each on one request at a time, the rest waiting in order.
// request(job, signal) → the worker's answer; a request called off while it
// waits is never sent. A worker that breaks is replaced.
export function workerPool({ size = 2, makeWorker = () => new Worker("/wem-worker.js") } = {}) {
  const idle = [],
    queue = [];
  let made = 0,
    sequence = 0;
  function finish(worker, settle) {
    const task = worker.task;
    worker.task = null;
    if (task) settle(task);
  }
  function start() {
    made++;
    const worker = makeWorker();
    worker.onmessage = ({ data }) => {
      finish(worker, (task) => (data.error ? task.reject(Error(data.error)) : task.resolve(data)));
      idle.push(worker);
      next();
    };
    worker.onerror = worker.onmessageerror = (event) => {
      event?.preventDefault?.();
      finish(worker, (task) => task.reject(Error("The audio decoder stopped. " + (event?.message ?? ""))));
      worker.terminate();
      made--;
      next();
    };
    return worker;
  }
  function next() {
    while (queue.length && (idle.length || made < size)) {
      const worker = idle.pop() ?? start(),
        task = (worker.task = queue.shift());
      worker.postMessage({ id: ++sequence, ...task.job });
    }
  }
  return {
    size,
    request(job, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(aborted());
        const task = { job, resolve, reject };
        queue.push(task);
        signal?.addEventListener(
          "abort",
          () => {
            const i = queue.indexOf(task);
            if (i < 0) return;
            queue.splice(i, 1);
            reject(aborted());
          },
          { once: true },
        );
        next();
      });
    },
  };
}

// Makes the page read its recordings through the workers: .wem files in
// pieces, and whole as decoded WAV where a whole recording is wanted (an
// audition, a download); anything else, the jukebox's Ogg files, as it is.
// `media` is the catalog's: it says how long each file is.
export function useWemRecordings(media = {}, options = {}) {
  const pool = workerPool({ size: Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1)), ...options });
  const sizes = new Map(Object.values(media).map((m) => [m.audio, m.bytes]));
  const wem = (path) => path.endsWith(".wem");
  const ask = (path, piece, signal) => pool.request({ path, size: sizes.get(path), piece }, signal);
  setPieceReader(async (path, from, frames, signal) => {
    if (!wem(path)) return { bytes: await fetchRecording(path, signal) };
    const { wav, piece } = await ask(path, { from, frames }, signal);
    return { bytes: wav, piece };
  }, pool.size);
  setLocalRecordingReader(async (path, signal) => (wem(path) ? (await ask(path, null, signal)).wav : fetchRecording(path, signal)));
  return pool;
}
