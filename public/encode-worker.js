self.onmessage = async ({ data: { preset, path, channelCount, channels } }) => {
  try {
    importScripts("/encoder/ffmpeg-core.js");
    const wasm = await fetch("/encoder/ffmpeg-core.wasm");
    if (!wasm.ok)
      throw Error("Local encoder missing. Run npm ci in the player checkout.");
    const core = await createFFmpegCore({
      wasmBinary: await wasm.arrayBuffer(),
    });
    const log = [];
    core.setLogger(({ message }) => {
      log.push(String(message).slice(-500));
      if (log.length > 8) log.shift();
    });
    let input = [];
    if (path) {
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
      input = ["-f", "f32le", "-ar", "48000", "-ac", "2"];
    }
    const [kind, quality] = preset.split("-");
    const options = {
      wav: ["pcm_f32le", "wav", "audio/wav"],
      mp3: ["libmp3lame", "mp3", "audio/mpeg"],
      vorbis: ["libvorbis", "ogg", "audio/ogg"],
      opus: ["opus", "ogg", "audio/ogg"],
    };
    const [codec, extension, mime] = options[kind];
    const output = "export." + extension;
    const args = [...input, "-i", "input", "-map", "0:a:0", "-c:a", codec];
    if (channelCount != null && (!Number.isInteger(channelCount) || channelCount < 1 || channelCount > 64))
      throw Error("Invalid recording channel count.");
    if (path && channelCount > 8) {
      const side = (start) =>
        Array.from(
          { length: Math.ceil((channelCount - start) / 2) },
          (_, i) => "c" + (start + 2 * i),
        ).join("+");
      args.push("-af", "pan=stereo|c0<" + side(0) + "|c1<" + side(1));
    }
    if (kind === "opus") args.push("-strict", "experimental", "-ar", "48000");
    if (path && channelCount > 2) args.push("-ac", "2");
    if (quality)
      args.push(
        kind === "vorbis" ? "-q:a" : "-b:a",
        kind === "vorbis" ? quality : quality + "k",
      );
    core.exec(...args, output);
    if (core.ret !== 0) throw Error("Encoding failed. " + log.join("\n"));
    const bytes = core.FS.readFile(output);
    self.postMessage({ bytes, extension, mime }, [bytes.buffer]);
  } catch (e) {
    self.postMessage({ error: e?.message || String(e ?? "") || "Encoding failed." });
  }
};
