// Runs one ffmpeg job; the command line comes from encode-args.js.
self.onmessage = async ({ data: { args, output, extension, mime, path, channels, input, compressedEncoder } }) => {
  try {
    importScripts("./encoder/ffmpeg-core.js");
    const wasm = await fetch("./encoder/ffmpeg-core.wasm" + (compressedEncoder ? ".gz" : ""));
    if (!wasm.ok)
      throw Error("Local encoder missing. Run npm ci in the player checkout.");
    const core = await createFFmpegCore({
      wasmBinary: compressedEncoder
        ? await new Response(wasm.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
        : await wasm.arrayBuffer(),
    });
    const log = [];
    core.setLogger(({ message }) => {
      log.push(String(message).slice(-500));
      if (log.length > 8) log.shift();
    });
    if (input) core.FS.writeFile("input", new Uint8Array(input));
    else if (path) {
      const r = await fetch("/data/" + path);
      if (!r.ok) throw Error("Recording unavailable.");
      core.FS.writeFile("input", new Uint8Array(await r.arrayBuffer()));
    } else {
      const [left, right] = channels.map((b) => new Float32Array(b));
      const pcm = new Float32Array(left.length * 2);
      for (let i = 0; i < left.length; i++) {
        pcm[2 * i] = left[i];
        pcm[2 * i + 1] = right[i];
      }
      core.FS.writeFile("input", new Uint8Array(pcm.buffer));
    }
    core.exec(...args);
    if (core.ret !== 0) throw Error("Encoding failed. " + log.join("\n"));
    const bytes = core.FS.readFile(output);
    self.postMessage({ bytes, extension, mime }, [bytes.buffer]);
  } catch (e) {
    self.postMessage({ error: e?.message || String(e ?? "") || "Encoding failed." });
  }
};
