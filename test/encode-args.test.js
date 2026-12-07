import test from "node:test";
import assert from "node:assert/strict";
import { ffmpegArgs } from "../public/encode-args.js";

// Pinned from encode-worker.js before the arguments moved to the main thread.
const pinned = [
  ["wav", true, 1, "wav", "audio/wav", ["-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "export.wav"]],
  ["wav", true, 2, "wav", "audio/wav", ["-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "export.wav"]],
  ["wav", true, 6, "wav", "audio/wav", ["-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "-ac", "2", "export.wav"]],
  ["wav", true, 10, "wav", "audio/wav", ["-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "export.wav"]],
  ["wav", false, 1, "wav", "audio/wav", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "export.wav"]],
  ["wav", false, 2, "wav", "audio/wav", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "export.wav"]],
  ["wav", false, 6, "wav", "audio/wav", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "export.wav"]],
  ["wav", false, 10, "wav", "audio/wav", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "pcm_f32le", "export.wav"]],
  ["mp3-128", true, 1, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", true, 2, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", true, 6, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-ac", "2", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", true, 10, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", false, 1, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", false, 2, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", false, 6, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-128", false, 10, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "128k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", true, 1, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", true, 2, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", true, 6, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-ac", "2", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", true, 10, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", false, 1, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", false, 2, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", false, 6, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-192", false, 10, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", true, 1, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", true, 2, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", true, 6, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-ac", "2", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", true, 10, "mp3", "audio/mpeg", ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", false, 1, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", false, 2, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", false, 6, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["mp3-320", false, 10, "mp3", "audio/mpeg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "export.mp3"]],
  ["vorbis-4", true, 1, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", true, 2, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", true, 6, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-ac", "2", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", true, 10, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", false, 1, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", false, 2, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", false, 6, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "4", "export.ogg"]],
  ["vorbis-4", false, 10, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "4", "export.ogg"]],
  ["vorbis-7", true, 1, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", true, 2, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", true, 6, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-ac", "2", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", true, 10, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-ac", "2", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", false, 1, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", false, 2, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", false, 6, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"]],
  ["vorbis-7", false, 10, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", "7", "export.ogg"]],
  ["opus-96", true, 1, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "96k", "export.ogg"]],
  ["opus-96", true, 2, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "96k", "export.ogg"]],
  ["opus-96", true, 6, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-ac", "2", "-b:a", "96k", "export.ogg"]],
  ["opus-96", true, 10, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-strict", "experimental", "-ar", "48000", "-ac", "2", "-b:a", "96k", "export.ogg"]],
  ["opus-96", false, 1, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "96k", "export.ogg"]],
  ["opus-96", false, 2, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "96k", "export.ogg"]],
  ["opus-96", false, 6, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "96k", "export.ogg"]],
  ["opus-96", false, 10, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "96k", "export.ogg"]],
  ["opus-160", true, 1, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "160k", "export.ogg"]],
  ["opus-160", true, 2, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "160k", "export.ogg"]],
  ["opus-160", true, 6, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-ac", "2", "-b:a", "160k", "export.ogg"]],
  ["opus-160", true, 10, "ogg", "audio/ogg", ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-af", "pan=stereo|c0<c0+c2+c4+c6+c8|c1<c1+c3+c5+c7+c9", "-strict", "experimental", "-ar", "48000", "-ac", "2", "-b:a", "160k", "export.ogg"]],
  ["opus-160", false, 1, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "160k", "export.ogg"]],
  ["opus-160", false, 2, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "160k", "export.ogg"]],
  ["opus-160", false, 6, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "160k", "export.ogg"]],
  ["opus-160", false, 10, "ogg", "audio/ogg", ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-b:a", "160k", "export.ogg"]],
];

test("ffmpeg arguments match the worker's for every preset and channel count", () => {
  for (const [preset, hasPath, channelCount, extension, mime, args] of pinned) {
    const job = ffmpegArgs({ preset, path: hasPath ? "a/b.wem" : undefined, channelCount });
    const label = preset + " " + (hasPath ? "file" : "mix") + " " + channelCount;
    assert.deepEqual(job.args, args, label);
    assert.equal(job.output, "export." + extension, label);
    assert.equal(job.extension, extension, label);
    assert.equal(job.mime, mime, label);
  }
});

test("ffmpeg arguments reject impossible channel counts and accept none", () => {
  for (const channelCount of [0, 65, 1.5, "2"])
    assert.throws(() => ffmpegArgs({ preset: "mp3-192", path: "a.wem", channelCount }), /Invalid recording channel count./);
  assert.deepEqual(ffmpegArgs({ preset: "mp3-192", path: "a.wem" }).args, ["-i", "input", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3", "export.mp3"]);
  assert.deepEqual(ffmpegArgs({ preset: "opus-96", path: "a.wem", channelCount: 64 }).args.slice(6, 8), ["-af", "pan=stereo|c0<" + Array.from({ length: 32 }, (_, i) => "c" + 2 * i).join("+") + "|c1<" + Array.from({ length: 32 }, (_, i) => "c" + (2 * i + 1)).join("+")]);
});
