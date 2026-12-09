import test from "node:test";
import assert from "node:assert/strict";
import { createExport } from "../../../src/state/exporter.ts";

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

// The store, seen as the dialog shows it: the old dialog's elements, read
// from the store's signals.
function setup(t, options = {}) {
  FakeWorker.all = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(URL, "createObjectURL", (blob) => "blob:" + blob.type);
  t.mock.method(URL, "revokeObjectURL", () => {});
  const saved = [];
  const store = createExport({
    makeWorker: () => new FakeWorker(),
    download: (url, name) => saved.push([url, name]),
    ...options,
  });
  return {
    openDownload: store.open,
    dialog: { get open() { return store.target.value !== null; }, close: store.close },
    format: {
      get value() { return store.format.value; },
      set value(v) { store.format.value = v; },
      get disabled() { return store.busy.value; },
      get children() { return store.options.value.map(([value, label]) => ({ label, value })); },
    },
    save: { onclick: store.save, get disabled() { return store.busy.value; } },
    status: { get textContent() { return store.status.value; } },
    nameLabel: { get textContent() { return store.target.value?.name ?? ""; } },
    saved,
  };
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
