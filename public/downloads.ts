import { localRecordingReader, recordingBlob } from "./recording-source.js";
import { Player } from "./engine.js";
import { RANK } from "./engine-ranks.js";
import { encodeFloat32Wav, wavFits, wavTooLong } from "./wav.js";
import { ffmpegArgs } from "./encode-args.js";

// What a recording is saved as: its own format, or WAV for the game's .wem
// (which the page decodes).
const extension = (path) => (path.endsWith(".wem") ? "wav" : path.split(".").pop());

// Format choices for a selection, as [preset, label]: the original file when
// there is one (else a WAV mix), then the encoded presets.
export function exportOptions(selection) {
  const suffix = selection.channels > 2 || !selection.path ? " · stereo" : "";
  return [
    selection.path
      ? [
          "original",
          "Original " + extension(selection.path).toUpperCase(),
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
}

// The source recording, saved as it is.
export const originalFile = (selection) => ({
  url: "/data/" + selection.path,
  name: exportTitle(selection.name, "original") + "." + extension(selection.path),
});

function exportTitle(name, preset) {
  const title = name.replaceAll(" · ", " - ");
  if (!preset.startsWith("mp3-")) return title;
  return title.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\x20-\x7e]/gu, "_");
}

// The encode worker's message: the ffmpeg job plus its input (a recording
// path, or two 48 kHz channel buffers).
export function encodeJob(selection, preset, channels) {
  return {
    ...ffmpegArgs({ preset, path: selection.path, channelCount: selection.channels, title: exportTitle(selection.name, preset) }),
    path: selection.path,
    channels,
  };
}

export function download(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  document.body.append(a);
  a.click();
  a.remove();
}

// Saves a Blob through a short-lived object URL.
export function downloadBlob(blob, name, save = download) {
  const url = URL.createObjectURL(blob);
  save(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

let mixes = 0;
async function mix(t) {
  // On the listener's own store: what is decoded for playback is not decoded
  // again, and the rest is claimed for this mix alone, under its own owner.
  const owner = "mix" + ++mixes,
    renderer = new Player(t.media, t.nodes, t.audio, owner);
  // Render with the game state the listener is hearing.
  renderer.settings = t.settings ?? {};
  renderer.sync = t.sync ?? renderer.sync;
  renderer.ctx = new OfflineAudioContext(
    2,
    Math.max(1, Math.round(t.segment.durationMs * 48)),
    48000,
  );
  const prepared = renderer.prepare(t.segment, t.variants);
  try {
    renderer.claim(owner, [{ prepared }], RANK.mix);
    await renderer.complete(prepared);
    renderer.schedule(prepared, 0, 0, 0, t.mix);
    const buffer = await renderer.ctx.startRendering();
    return [
      buffer.getChannelData(0).slice().buffer,
      buffer.getChannelData(1).slice().buffer,
    ];
  } finally {
    renderer.release(owner);
  }
}

// The download dialog's elements in index.html.
export function exportDialogElements(root = document) {
  const dialog = root.querySelector("#export-dialog");
  return {
    dialog,
    format: dialog.querySelector("select"),
    save: dialog.querySelector("#export-save"),
    status: dialog.querySelector("#export-status"),
    nameLabel: root.querySelector("#export-name"),
  };
}

export function createDownloads({
  dialog,
  format,
  save,
  status,
  nameLabel,
  makeWorker = () => new Worker(new URL("./encode-worker.js", import.meta.url)),
  makeOption = (label, id) => new Option(label, id),
  renderMix = mix,
  download: saveUrl = download,
}) {
  let target,
    worker,
    generation = 0;

  function openDownload(selection) {
    target = selection;
    nameLabel.textContent = selection.name;
    format.replaceChildren(
      ...exportOptions(selection).map(([id, label]) => makeOption(label, id)),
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
  save.onclick = async () => {
    const t = target,
      job = ++generation,
      preset = format.value;
    if (preset === "original") {
      const file = originalFile(t);
      if (localRecordingReader) {
        save.disabled = true;
        try {
          const blob = await recordingBlob(t.path);
          if (job !== generation) return;
          downloadBlob(blob, file.name, saveUrl);
        } catch (error) {
          if (job === generation) { status.textContent = error.message; save.disabled = false; }
          return;
        }
      } else saveUrl(file.url, file.name);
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
      const channels = t.path ? null : t.render ? await t.render() : await renderMix(t);
      if (job !== generation) return;
      if (preset === "wav" && channels) {
        // Refused before the file is built: RIFF sizes are 32-bit.
        const frames = Math.min(...channels.map((b) => b.byteLength / 4));
        if (!wavFits(frames)) throw wavTooLong(frames, 48000);
        const [left, right] = channels.map((b) => new Float32Array(b));
        const bytes = encodeFloat32Wav(left, right, 48000);
        downloadBlob(new Blob([bytes], { type: "audio/wav" }), exportTitle(t.name, preset) + ".wav", saveUrl);
        dialog.close();
        return;
      }
      status.textContent = "Encoding…";
      const message = encodeJob(t, preset, channels);
      if (globalThis.document?.documentElement?.hasAttribute("data-static-build")) message.compressedEncoder = true;
      if (localRecordingReader) {
        if (t.path) message.input = await localRecordingReader(t.path);
        if (job !== generation) return;
      }
      worker = makeWorker();
      worker.onerror = (e) => fail(e.message || "Encoder failed to load.");
      worker.onmessageerror = () => fail("Could not read the encoder response.");
      worker.onmessage = ({ data }) => {
        if (job !== generation) return;
        if (!data || "error" in data || !data.bytes?.byteLength || !data.extension || !data.mime) {
          fail(data?.error || "Encoder returned no usable recording.");
          return;
        }
        downloadBlob(
          new Blob([data.bytes], { type: data.mime }),
          exportTitle(t.name, preset) + "." + data.extension,
          saveUrl,
        );
        dialog.close();
      };
      worker.postMessage(message, channels || (message.input ? [message.input] : []));
    } catch (error) {
      fail(error.message);
    }
  };

  return { openDownload };
}
