// An exported catalog's source of bytes. The catalog keeps each recording as
// the game's own .wem file under /data/, an ordinary static file; this worker
// reads the ranges of it that are needed (http-recording.js) and has
// vgmstream.js decode them, the same as it does bytes from any other source.
//
//   { id, path, size, piece: { from, frames } } → { id, wav, piece }
//       those frames as a 16-bit WAV and where they are ({ start, frames,
//       total }); without `piece`, asked for or answered, the wav is all of
//       the recording. `size` is the file's length in bytes, when known.
//   any failure → { id, error }
importScripts("/decoder/vgmstream-runtime.js"); // createVgmRuntime(module)

let tools;
// Loaded on first use; a failed load is tried again by the next request.
function loaded() {
  tools ??= Promise.all([
    import("/vgmstream.js"),
    import("/http-recording.js"),
    fetch("/decoder/vgmstream-cli.wasm").then(async (response) => {
      if (!response.ok) throw Error("The audio decoder is missing from this site.");
      return WebAssembly.compile(await response.arrayBuffer());
    }),
  ]).then(([{ vgmstream }, source, module]) => ({ ...source, decoder: vgmstream(() => createVgmRuntime(module)) }));
  tools.catch(() => (tools = null));
  return tools;
}

self.onmessage = async ({ data: { id, path, size, piece } }) => {
  try {
    const { decoder, httpRecording, httpSize } = await loaded(),
      url = "/data/" + path;
    const recording = httpRecording(url, size ?? (await httpSize(url)));
    const result = await decoder.decode(path, recording, piece);
    postMessage({ id, wav: result.wav.buffer, piece: result.piece }, [result.wav.buffer]);
  } catch (error) {
    postMessage({ id, error: error?.message ?? String(error) });
  }
};
