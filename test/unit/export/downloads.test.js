import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  createDownloads,
  downloadBlob,
  encodeJob,
  exportDialogElements,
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

test("the dialog's elements come from index.html's ids", () => {
  const nodes = {};
  const dialog = { querySelector: (s) => (nodes[s] ??= { s }) };
  const root = { querySelector: (s) => (s === "#export-dialog" ? dialog : (nodes[s] ??= { s })) };
  assert.deepEqual(exportDialogElements(root), {
    dialog,
    format: { s: "select" },
    save: { s: "#export-save" },
    status: { s: "#export-status" },
    nameLabel: { s: "#export-name" },
  });
});

class FakeWorker {
  static all = [];
  constructor() {
    this.posted = [];
    this.terminated = false;
    FakeWorker.all.push(this);
  }
  postMessage(message, transfer) {
    this.posted.push({ message, transfer });
  }
  terminate() {
    this.terminated = true;
  }
}

function setup(t, options = {}) {
  FakeWorker.all = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(URL, "createObjectURL", (blob) => "blob:" + blob.type);
  t.mock.method(URL, "revokeObjectURL", () => {});
  const dialog = {
    open: false,
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
      this.onclose?.();
    },
  };
  const format = {
    value: "",
    disabled: true,
    children: [],
    replaceChildren(...children) {
      this.children = children;
    },
  };
  const save = { disabled: true };
  const status = { textContent: "stale" };
  const nameLabel = { textContent: "" };
  const saved = [];
  const controller = createDownloads({
    dialog,
    format,
    save,
    status,
    nameLabel,
    makeWorker: () => new FakeWorker(),
    makeOption: (label, value) => ({ label, value }),
    download: (url, name) => saved.push([url, name]),
    ...options,
  });
  return { ...controller, dialog, format, save, status, nameLabel, saved };
}

test("opening the dialog lists the formats and shows the name", (t) => {
  const d = setup(t);
  d.openDownload({ name: "Theme - 12", path: "audio/12.flac", channels: 2 });
  assert.equal(d.nameLabel.textContent, "Theme - 12");
  assert.deepEqual(d.format.children[0], { label: "Original FLAC", value: "original" });
  assert.equal(d.format.children.length, 8);
  assert.equal(d.save.disabled, false);
  assert.equal(d.format.disabled, false);
  assert.equal(d.status.textContent, "");
  assert.equal(d.dialog.open, true);
});

test("saving the original downloads the source path and closes", async (t) => {
  const d = setup(t);
  d.openDownload({ name: "Theme - 12", path: "audio/12.flac", channels: 2 });
  d.format.value = "original";
  await d.save.onclick();
  assert.deepEqual(d.saved, [["/data/audio/12.flac", "Theme - 12.flac"]]);
  assert.equal(d.dialog.open, false);
  assert.equal(FakeWorker.all.length, 0);
});

test("a WAV mix is encoded on the page from the rendered channels", async (t) => {
  const d = setup(t, {
    renderMix: async () => [new Float32Array([0.5]).buffer, new Float32Array([-0.5]).buffer],
  });
  d.openDownload({ name: "Mix" });
  d.format.value = "wav";
  await d.save.onclick();
  assert.deepEqual(d.saved, [["blob:audio/wav", "Mix.wav"]]);
  assert.equal(d.dialog.open, false);
  assert.equal(FakeWorker.all.length, 0);
});

test("a WAV mix too long for a WAV file is refused in the status", async (t) => {
  // Two channels of 3.2 hours, as their lengths alone: nothing that size is made.
  const huge = { byteLength: 4 * Math.ceil(3.2 * 3600 * 48000) };
  const d = setup(t, { renderMix: async () => [huge, huge] });
  d.openDownload({ name: "Mix" });
  d.format.value = "wav";
  await d.save.onclick();
  assert.match(d.status.textContent, /too long for a WAV file/);
  assert.deepEqual(d.saved, []);
  assert.equal(d.dialog.open, true);
  assert.equal(d.save.disabled, false);
  assert.equal(FakeWorker.all.length, 0);
});

test("encoded saves post the ffmpeg job and download the worker's result", async (t) => {
  const d = setup(t);
  d.openDownload({ name: "Part", path: "audio/1.wav", channels: 6 });
  d.format.value = "opus-96";
  await d.save.onclick();
  assert.equal(d.status.textContent, "Encoding…");
  assert.equal(d.save.disabled, true);
  const [worker] = FakeWorker.all;
  assert.deepEqual(worker.posted, [
    {
      message: {
        args: ["-i", "input", "-map", "0:a:0", "-c:a", "opus", "-strict", "experimental", "-ar", "48000", "-ac", "2", "-b:a", "96k", "export.ogg"],
        output: "export.ogg",
        extension: "ogg",
        mime: "audio/ogg",
        path: "audio/1.wav",
        channels: null,
      },
      transfer: [],
    },
  ]);
  worker.onmessage({ data: { bytes: new Uint8Array(4), extension: "ogg", mime: "audio/ogg" } });
  assert.deepEqual(d.saved, [["blob:audio/ogg", "Part.ogg"]]);
  assert.equal(d.dialog.open, false);
  assert.equal(worker.terminated, true);
});

test("rendered channels are transferred to the worker", async (t) => {
  const channels = [new ArrayBuffer(8), new ArrayBuffer(8)];
  const d = setup(t);
  d.openDownload({ name: "Log", render: async () => channels });
  d.format.value = "mp3-128";
  await d.save.onclick();
  const [{ message, transfer }] = FakeWorker.all[0].posted;
  assert.equal(message.channels, channels);
  assert.equal(transfer, channels);
});

test("a result from a superseded job is ignored", async (t) => {
  const d = setup(t);
  d.openDownload({ name: "First", path: "audio/1.wav", channels: 2 });
  d.format.value = "mp3-192";
  await d.save.onclick();
  const [first] = FakeWorker.all;
  d.dialog.close();
  assert.equal(first.terminated, true);
  d.openDownload({ name: "Nýx · TSG · Combat 3_星", path: "audio/2.wav", channels: 2 });
  d.format.value = "mp3-192";
  await d.save.onclick();
  const second = FakeWorker.all[1];
  assert.ok(second.posted[0].message.args.includes("title=Nyx - TSG - Combat 3__"));
  first.onmessage({ data: { bytes: new Uint8Array(4), extension: "mp3", mime: "audio/mpeg" } });
  first.onerror({ message: "late" });
  assert.deepEqual(d.saved, []);
  assert.equal(d.status.textContent, "Encoding…");
  second.onmessage({ data: { bytes: new Uint8Array(4), extension: "mp3", mime: "audio/mpeg" } });
  assert.deepEqual(d.saved, [["blob:audio/mpeg", "Nyx - TSG - Combat 3__.mp3"]]);
});

test("a render finishing after the dialog closed starts no encode", async (t) => {
  let finish;
  const d = setup(t);
  d.openDownload({ name: "Log", render: () => new Promise((r) => (finish = r)) });
  d.format.value = "mp3-128";
  const saving = d.save.onclick();
  assert.equal(d.status.textContent, "Rendering the log…");
  d.dialog.close();
  finish([new ArrayBuffer(8), new ArrayBuffer(8)]);
  await saving;
  assert.equal(FakeWorker.all.length, 0);
  assert.deepEqual(d.saved, []);
});

test("worker failures are shown in the status and re-enable the dialog", async (t) => {
  const d = setup(t);
  const cases = [
    [(w) => w.onmessage({ data: { error: "Encoding failed. boom" } }), "Encoding failed. boom"],
    [(w) => w.onmessage({ data: { bytes: new Uint8Array(0), extension: "mp3", mime: "audio/mpeg" } }), "Encoder returned no usable recording."],
    [(w) => w.onerror({}), "Encoder failed to load."],
    [(w) => w.onerror({ message: "404" }), "404"],
    [(w) => w.onmessageerror(), "Could not read the encoder response."],
  ];
  d.openDownload({ name: "Part", path: "audio/1.wav", channels: 2 });
  for (const [act, message] of cases) {
    d.format.value = "mp3-128";
    await d.save.onclick();
    const worker = FakeWorker.all.at(-1);
    act(worker);
    assert.equal(d.status.textContent, message);
    assert.equal(worker.terminated, true);
    assert.equal(d.save.disabled, false);
    assert.equal(d.format.disabled, false);
    assert.equal(d.dialog.open, true);
  }
  assert.deepEqual(d.saved, []);
});

test("an invalid channel count is reported without starting the encoder", async (t) => {
  const d = setup(t);
  d.openDownload({ name: "Part", path: "audio/1.wav", channels: 65 });
  d.format.value = "mp3-128";
  await d.save.onclick();
  assert.equal(d.status.textContent, "Invalid recording channel count.");
  assert.equal(FakeWorker.all.length, 0);
  assert.equal(d.save.disabled, false);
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
