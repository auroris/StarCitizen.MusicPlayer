// Audio for an exported catalog whose recordings are the game's .wem files,
// served as static files: a few workers (src/workers/wem-worker.ts) fetch byte
// ranges of them and decode, so playback reads a piece at a time over HTTP
// and the server only has to serve files.
import { fetchRecording, setLocalRecordingReader, setPieceReader } from "./recording-source.ts";

export type DecodeJob = { path: string; size?: number; piece?: { from: number; frames: number } | null };
export type DecodeAnswer = { wav: ArrayBuffer; piece?: { start: number; frames: number; total: number } };
type Task = { job: DecodeJob; dequeue(): void; resolve: (data: DecodeAnswer) => void; reject: (reason: unknown) => void };
type DecoderWorker = Worker & { task?: Task | null };

const aborted = () => new DOMException("Aborted", "AbortError");

// `size` workers, each on one request at a time, the rest waiting in order.
// request(job: DecodeJob, signal?: AbortSignal) → the worker's answer; a request called off while it
// waits is never sent. A worker that breaks is replaced.
export function workerPool({ size = 2, makeWorker = () => new Worker("/wem-worker.js") } = {}) {
  const idle: DecoderWorker[] = [],
    queue: Task[] = [];
  let made = 0,
    sequence = 0;
  function finish(worker: DecoderWorker, settle: (task: Task) => void) {
    const task = worker.task;
    worker.task = null;
    if (task) settle(task);
  }
  function start() {
    const worker: DecoderWorker = makeWorker();
    made++;
    worker.onmessage = ({ data }: MessageEvent<DecodeAnswer | { error: string }>) => {
      finish(worker, (task) => ("error" in data ? task.reject(Error(data.error)) : task.resolve(data)));
      idle.push(worker);
      next();
    };
    const failed = (event: Event) => {
      event?.preventDefault?.();
      finish(worker, (task) => task.reject(Error("The audio decoder stopped. " + ("message" in event ? event.message : ""))));
      worker.onerror = worker.onmessageerror = worker.onmessage = null;
      const index = idle.indexOf(worker);
      if (index >= 0) idle.splice(index, 1);
      worker.terminate();
      made--;
      next();
    };
    worker.onerror = worker.onmessageerror = failed;
    return worker;
  }
  function next() {
    while (queue.length && (idle.length || made < size)) {
      const task = queue.shift()!;
      task.dequeue();
      let worker;
      try {
        worker = idle.pop() ?? start();
        worker.task = task;
        worker.postMessage({ id: ++sequence, ...task.job });
      } catch (error) {
        if (worker) {
          worker.task = null;
          idle.push(worker);
        }
        task.reject(error);
      }
    }
  }
  return {
    size,
    request(job: DecodeJob, signal?: AbortSignal) {
      return new Promise<DecodeAnswer>((resolve, reject) => {
        if (signal?.aborted) return reject(aborted());
        const cancel = () => {
          const i = queue.indexOf(task);
          if (i >= 0) queue.splice(i, 1);
          reject(aborted());
        };
        const task = { job, resolve, reject, dequeue: () => signal?.removeEventListener("abort", cancel) };
        queue.push(task);
        signal?.addEventListener("abort", cancel, { once: true });
        next();
      });
    },
  };
}

// Makes the page read its recordings through the workers: .wem files in
// pieces, and whole as decoded WAV where a whole recording is wanted (an
// audition, a download); anything else, the jukebox's Ogg files, as it is.
// `media` is the catalog's: it says how long each file is.
export function useWemRecordings(media: Record<number, {audio: string; bytes?: number}> = {}, options: Parameters<typeof workerPool>[0] = {}) {
  const pool = workerPool({ size: Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1)), ...options });
  const sizes = new Map(Object.values(media).map((m) => [m.audio, m.bytes]));
  const wem = (path: string) => path.endsWith(".wem");
  const ask = (path: string, piece?: DecodeJob['piece'], signal?: AbortSignal) => pool.request({ path, size: sizes.get(path), piece }, signal);
  setPieceReader(async (path, from, frames, signal) => {
    if (!wem(path)) return { bytes: await fetchRecording(path, signal) };
    const { wav, piece } = await ask(path, { from, frames }, signal);
    return { bytes: wav, piece };
  }, pool.size);
  setLocalRecordingReader(async (path, signal) => (wem(path) ? (await ask(path, null, signal)).wav : fetchRecording(path, signal)));
  return pool;
}
