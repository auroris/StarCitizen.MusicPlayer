// Runs one ffmpeg job; the command line comes from encode-args.ts.
declare function importScripts(...urls: string[]): void;
declare function createFFmpegCore(options: { wasmBinary: ArrayBuffer }): Promise<{
  FS: { writeFile(path: string, bytes: Uint8Array): void; readFile(path: string): Uint8Array<ArrayBuffer> };
  setLogger(log: (line: { message: string }) => void): void;
  exec(...args: string[]): void;
  ret: number;
}>;

type EncodeJob = ReturnType<typeof import("../src/export/downloads.ts").encodeJob> & { input?: ArrayBuffer; compressedEncoder?: boolean };

self.onmessage = async ({ data: { args, output, extension, mime, path, channels, input, compressedEncoder } }: MessageEvent<EncodeJob>) => {
  try {
    importScripts("./encoder/ffmpeg-core.js");
    const wasm = await fetch("./encoder/ffmpeg-core.wasm" + (compressedEncoder ? ".gz" : ""));
    if (!wasm.ok)
      throw Error("Local encoder missing. Run npm ci in the player checkout.");
    const core = await createFFmpegCore({
      wasmBinary: compressedEncoder
        ? await new Response(wasm.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
        : await wasm.arrayBuffer(),
    });
    const log: string[] = [];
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
      if (!channels || channels.length !== 2) throw Error("A stereo mix requires two channels.");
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
    self.postMessage({ bytes, extension, mime }, { transfer: [bytes.buffer] });
  } catch (e) {
    self.postMessage({ error: (e instanceof Error ? e.message : String(e ?? "")) || "Encoding failed." });
  }
};
