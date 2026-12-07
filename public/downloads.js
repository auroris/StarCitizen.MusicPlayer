import { Player } from "./engine.js";
import { encodeFloat32Wav } from "./wav.js";

const dialog = document.querySelector("#export-dialog");
const format = dialog.querySelector("select");
const save = dialog.querySelector("#export-save");
const status = dialog.querySelector("#export-status");
let target,
  worker,
  generation = 0;

export function openDownload(selection) {
  target = selection;
  document.querySelector("#export-name").textContent = selection.name;
  const suffix = selection.channels > 2 || !selection.path ? " · stereo" : "";
  const options = [
    selection.path
      ? [
          "original",
          "Original " + selection.path.split(".").pop().toUpperCase(),
        ]
      : ["wav", "WAV mix · stereo"],
    ...[128, 192, 320].map((rate) => [
      "mp3-" + rate,
      "MP3 · " + rate + " kbps" + suffix,
    ]),
    ...[4, 7].map((q) => ["vorbis-" + q, "Ogg Vorbis · quality " + q + suffix]),
    ...[96, 160].map((rate) => [
      "opus-" + rate,
      "Ogg Opus · " + rate + " kbps" + suffix,
    ]),
  ];
  format.replaceChildren(
    ...options.map(([id, label]) => new Option(label, id)),
  );
  save.disabled = format.disabled = false;
  status.textContent = "";
  dialog.showModal();
}

dialog.onclose = () => {
  generation++;
  worker?.terminate();
  worker = null;
  target = null;
};
export function download(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  document.body.append(a);
  a.click();
  a.remove();
}
async function mix(t) {
  const renderer = new Player(t.media, t.nodes);
  // Render with the game state the listener is hearing.
  renderer.settings = t.settings ?? {};
  renderer.sync = t.sync ?? renderer.sync;
  renderer.ctx = new OfflineAudioContext(
    2,
    Math.max(1, Math.round(t.segment.durationMs * 48)),
    48000,
  );
  const prepared =
    t.prepared &&
    [...t.prepared.buffers.values()].every(
      (b) => b.sampleRate === renderer.ctx.sampleRate,
    )
      ? t.prepared
      : await renderer.prepare(t.segment, t.variants);
  renderer.schedule(prepared, 0, 0, 0, t.mix);
  const buffer = await renderer.ctx.startRendering();
  return [
    buffer.getChannelData(0).slice().buffer,
    buffer.getChannelData(1).slice().buffer,
  ];
}
save.onclick = async () => {
  const t = target,
    job = ++generation,
    preset = format.value;
  if (preset === "original") {
    download("/data/" + t.path, t.name + "." + t.path.split(".").pop());
    dialog.close();
    return;
  }
  save.disabled = format.disabled = true;
  const fail = (message) => {
    if (job !== generation) return;
    worker?.terminate();
    worker = null;
    status.textContent = message;
    save.disabled = format.disabled = false;
  };
  try {
    status.textContent = t.path
      ? "Preparing recording…"
      : t.render
        ? "Rendering the log…"
        : "Rendering selected layers…";
    // A selection can bring its own renderer: two 48 kHz channels.
    const channels = t.path ? null : t.render ? await t.render() : await mix(t);
    if (job !== generation) return;
    if (preset === "wav" && channels) {
      const [left, right] = channels.map((b) => new Float32Array(b));
      const bytes = encodeFloat32Wav(left, right, 48000);
      const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      download(url, t.name + ".wav");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      dialog.close();
      return;
    }
    status.textContent = "Encoding…";
    worker = new Worker("/encode-worker.js");
    worker.onerror = (e) => fail(e.message || "Encoder failed to load.");
    worker.onmessageerror = () => fail("Could not read the encoder response.");
    worker.onmessage = ({ data }) => {
      if (job !== generation) return;
      if (!data || "error" in data || !data.bytes?.byteLength || !data.extension || !data.mime) {
        fail(data?.error || "Encoder returned no usable recording.");
        return;
      }
      const url = URL.createObjectURL(
        new Blob([data.bytes], { type: data.mime }),
      );
      download(url, t.name + "." + data.extension);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      dialog.close();
    };
    worker.postMessage(
      { preset, path: t.path, channelCount: t.channels, channels },
      channels || [],
    );
  } catch (error) {
    fail(error.message);
  }
};
