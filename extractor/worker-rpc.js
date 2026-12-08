// Request/response correlation over a worker-like port ({ postMessage, on }).
// Replies are { id, ... } or { id, error }; a request resolves with
// answer(reply). By default that is the audio worker's: the WAV, or
// { wav, piece } when the reply says which piece of the recording it is.
// Messages without a pending id are ignored. The first error or exit rejects
// every pending and later request. No Node or DOM APIs: the browser's archive
// client (browser/archive-client.js) shares it.
const audioAnswer = ({ wav, piece }) => (piece ? { wav, piece } : wav);
export function workerRpc(port, onExit, answer = audioAnswer) {
  const requests = new Map();
  let next = 0,
    failure;
  function fail(error) {
    if (failure) return;
    failure = error;
    onExit?.();
    for (const { reject } of requests.values()) reject(failure);
    requests.clear();
  }
  port.on("error", fail);
  port.on("exit", (code) => {
    fail(Error("Audio worker exited (" + code + ")"));
  });
  port.on("message", (reply) => {
    const request = requests.get(reply?.id);
    if (!request) return;
    requests.delete(reply.id);
    if (reply.error) request.reject(Error(reply.error));
    else request.resolve(answer(reply));
  });
  return {
    request(job, transfer) {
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
