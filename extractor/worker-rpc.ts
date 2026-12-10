interface Reply { id: number; error?: string; wav?: Uint8Array; piece?: { start: number; frames: number; total: number }; [key: string]: unknown }
interface Port {
  postMessage(message: object, transfer?: ArrayBuffer[]): void;
  on(...event: ["error", (error: Error) => void] | ["exit", (code: number) => void] | ["message", (reply: Reply) => void]): void;
}

// Request/response correlation over a worker-like port ({ postMessage, on }).
// Replies are { id, ... } or { id, error }; a request resolves with
// answer(reply). By default that is the audio worker's: the WAV, or
// { wav, piece } when the reply says which piece of the recording it is.
// Messages without a pending id are ignored. The first error or exit rejects
// every pending and later request. No Node or DOM APIs: the browser's archive
// client (browser/archive-client.ts) shares it.
const audioAnswer = ({ wav, piece }: Reply) => (piece ? { wav, piece } : wav);
export function workerRpc(port: Port, onExit?: () => void, answer: (reply: Reply) => unknown = audioAnswer) {
  const requests = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>();
  let next = 0,
    failure: Error | undefined;
  function fail(error: Error) {
    if (failure) return;
    failure = error;
    onExit?.();
    for (const { reject } of requests.values()) reject(failure);
    requests.clear();
  }
  port.on("error", fail);
  port.on("exit", (code: number) => {
    fail(Error("Audio worker exited (" + code + ")"));
  });
  port.on("message", (reply: Reply) => {
    const request = requests.get(reply?.id);
    if (!request) return;
    requests.delete(reply.id);
    if (reply.error) request.reject(Error(reply.error));
    else request.resolve(answer(reply));
  });
  return {
    close: fail,
    request(job: object, transfer?: ArrayBuffer[]) {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const id = ++next;
        requests.set(id, { resolve, reject });
        try {
          port.postMessage({ id, ...job }, transfer);
        } catch (error) {
          requests.delete(id);
          reject(error);
        }
      });
    },
  };
}
