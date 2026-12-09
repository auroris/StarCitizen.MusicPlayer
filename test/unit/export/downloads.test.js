import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  downloadBlob,
  encodeJob,
  exportOptions,
  originalFile,
} from "../../../src/export/downloads.ts";

test("export options offer the original file or a stereo WAV mix, then encoded presets", () => {
  assert.deepEqual(exportOptions({ name: "a", path: "audio/1.flac", channels: 2 }), [
    ["original", "Original FLAC"],
    ["mp3-128", "MP3 · 128 kbps"],
    ["mp3-192", "MP3 · 192 kbps"],
    ["mp3-320", "MP3 · 320 kbps"],
    ["vorbis-4", "Ogg Vorbis · quality 4"],
    ["vorbis-7", "Ogg Vorbis · quality 7"],
    ["opus-96", "Ogg Opus · 96 kbps"],
    ["opus-160", "Ogg Opus · 160 kbps"],
  ]);
  assert.deepEqual(exportOptions({ name: "a", path: "audio/1.wav", channels: 6 }), [
    ["original", "Original WAV"],
    ["mp3-128", "MP3 · 128 kbps · stereo"],
    ["mp3-192", "MP3 · 192 kbps · stereo"],
    ["mp3-320", "MP3 · 320 kbps · stereo"],
    ["vorbis-4", "Ogg Vorbis · quality 4 · stereo"],
    ["vorbis-7", "Ogg Vorbis · quality 7 · stereo"],
    ["opus-96", "Ogg Opus · 96 kbps · stereo"],
    ["opus-160", "Ogg Opus · 160 kbps · stereo"],
  ]);
  assert.deepEqual(exportOptions({ name: "a" }), [
    ["wav", "WAV mix · stereo"],
    ["mp3-128", "MP3 · 128 kbps · stereo"],
    ["mp3-192", "MP3 · 192 kbps · stereo"],
    ["mp3-320", "MP3 · 320 kbps · stereo"],
    ["vorbis-4", "Ogg Vorbis · quality 4 · stereo"],
    ["vorbis-7", "Ogg Vorbis · quality 7 · stereo"],
    ["opus-96", "Ogg Opus · 96 kbps · stereo"],
    ["opus-160", "Ogg Opus · 160 kbps · stereo"],
  ]);
});

test("original files keep their extension and encoded jobs carry the ffmpeg command", () => {
  // The game's own format is decoded by the page and saved as WAV.
  assert.equal(exportOptions({ name: "a", path: "audio/1.wem", channels: 2 })[0][1], "Original WAV");
  assert.equal(originalFile({ name: "Theme - 12", path: "audio/12.wem" }).name, "Theme - 12.wav");
  assert.deepEqual(originalFile({ name: "Theme - 12", path: "audio/12.flac" }), {
    url: "/data/audio/12.flac",
    name: "Theme - 12.flac",
  });
  const channels = [new ArrayBuffer(8), new ArrayBuffer(8)];
  assert.deepEqual(encodeJob({ name: "Mix" }, "vorbis-7", channels), {
    args: ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"],
    output: "export.ogg",
    extension: "ogg",
    mime: "audio/ogg",
    path: undefined,
    channels,
  });
  assert.deepEqual(encodeJob({ name: "Part", path: "audio/1.wav", channels: 6 }, "mp3-320", null), {
    args: ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-ac", "2", "-b:a", "320k", "-id3v2_version", "3", "-metadata", "title=Part", "export.mp3"],
    output: "export.mp3",
    extension: "mp3",
    mime: "audio/mpeg",
    path: "audio/1.wav",
    channels: null,
  });
});

test("downloadBlob saves an object URL and revokes it after a minute", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const revoked = [];
  t.mock.method(URL, "createObjectURL", (blob) => "blob:" + blob.type);
  t.mock.method(URL, "revokeObjectURL", (url) => revoked.push(url));
  const saved = [];
  downloadBlob(new Blob(["x"], { type: "audio/ogg" }), "Song.ogg", (url, name) => saved.push([url, name]));
  assert.deepEqual(saved, [["blob:audio/ogg", "Song.ogg"]]);
  t.mock.timers.tick(59999);
  assert.deepEqual(revoked, []);
  t.mock.timers.tick(1);
  assert.deepEqual(revoked, ["blob:audio/ogg"]);
});

test("the encode worker runs exactly the posted command line", async () => {
  const source = stripTypeScriptTypes(fs.readFileSync(new URL("../../../src/workers/encode-worker.ts", import.meta.url), "utf8"));
  const run = async (message) => {
    const self = {},
      written = {};
    let exec, posted;
    const scope = {
      self,
      importScripts() {},
      fetch: async (url) => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(url).buffer }),
      createFFmpegCore: async () => ({
        setLogger() {},
        FS: {
          writeFile: (name, data) => (written[name] = data),
          readFile: (name) => new TextEncoder().encode(name),
        },
        exec: (...args) => (exec = args),
        ret: 0,
      }),
    };
    new Function(...Object.keys(scope), source)(...Object.values(scope));
    self.postMessage = (m) => (posted = m);
    await self.onmessage({ data: message });
    return { exec, posted, written };
  };
  const file = await run(encodeJob({ name: "Part", path: "audio/1.wav", channels: 10 }, "vorbis-4", null));
  assert.deepEqual(file.exec, ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "-q:a", "4", "export.ogg"]);
  assert.equal(new TextDecoder().decode(file.written.input), "/data/audio/1.wav");
  assert.equal(new TextDecoder().decode(file.posted.bytes), "export.ogg");
  assert.equal(file.posted.extension, "ogg");
  assert.equal(file.posted.mime, "audio/ogg");
  const channels = [new Float32Array([1, 2]).buffer, new Float32Array([3, 4]).buffer];
  const mix = await run(encodeJob({ name: "Mix" }, "mp3-192", channels));
  assert.deepEqual(mix.exec.slice(0, 6), ["-f", "f32le", "-ar", "48000", "-ac", "2"]);
  assert.deepEqual([...new Float32Array(mix.written.input.buffer)], [1, 3, 2, 4]);
  assert.equal(mix.posted.mime, "audio/mpeg");
});
