// Request/response correlation over a worker-like port ({ postMessage, on }).
// Replies are { id, wav } or { id, error }; a request resolves with the WAV,
// or with { wav, piece } when the reply says which piece of the recording it
// is. The first error or exit rejects every pending and later request.
export function workerRpc(port, onExit) {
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
  port.on("message", ({ id, wav, error, piece }) => {
    const request = requests.get(id);
    if (!request) return;
    requests.delete(id);
    if (error) request.reject(Error(error));
    else request.resolve(piece ? { wav, piece } : wav);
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
