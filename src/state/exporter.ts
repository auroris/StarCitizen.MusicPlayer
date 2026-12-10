// The export store: what the export dialog is saving and how it goes.
// `target` is the selection being exported (null: the dialog is closed),
// `format` the preset chosen from `options`, `status` what the dialog says,
// `busy` while a file is being made. save() makes the file in the format
// chosen: the original as it is, a WAV mix on the page, anything else in
// the encode worker; a save that a later one or a close overtook is
// dropped. `makeWorker`, `renderMix` and `download` are injectable for tests.
import { computed, signal } from "@preact/signals-core";
import { localRecordingReader, recordingBlob } from "../audio/recording-source.ts";
import { encodeFloat32Wav, wavFits, wavTooLong } from "../audio/wav.ts";
import {
  download, downloadBlob, encodeJob, exportOptions, exportTitle, mix, originalFile, type DownloadSelection,
} from "../export/downloads.ts";

export function createExport({
  makeWorker = () => new Worker(new URL("./encode-worker.js", import.meta.url)),
  renderMix = mix,
  download: saveUrl = download,
  compressedEncoder = false,
}: { makeWorker?: () => Worker; renderMix?: typeof mix; download?: typeof download; /** The encoder's WebAssembly is served gzip-compressed (the host's). */ compressedEncoder?: boolean } = {}) {
  const target = signal<DownloadSelection | null>(null),
    format = signal(""),
    status = signal(""),
    busy = signal(false);
  const options = computed(() => (target.value ? exportOptions(target.value) : []));
  let worker: Worker | null = null,
    generation = 0;

  let reading: AbortController | undefined;

  function open(selection: DownloadSelection) {
    close();
    target.value = selection;
    format.value = options.value[0]?.[0] ?? "";
    status.value = "";
    busy.value = false;
  }

  function close() {
    generation++;
    reading?.abort();
    reading = undefined;
    worker?.terminate();
    worker = null;
    target.value = null;
  }

  async function save() {
    if (busy.peek()) return;
    const t = target.value,
      job = ++generation,
      preset = format.value;
    if (!t) return;
    reading = new AbortController();
    if (preset === "original" && t.path) {
      const file = originalFile({ path: t.path, name: t.name });
      if (localRecordingReader) {
        busy.value = true;
        try {
          const blob = await recordingBlob(t.path, reading.signal);
          if (job !== generation) return;
          downloadBlob(blob, file.name, saveUrl);
        } catch (error) {
          if (job === generation) {
            status.value = error instanceof Error ? error.message : String(error);
            busy.value = false;
          }
          return;
        }
      } else saveUrl(file.url, file.name);
      close();
      return;
    }
    busy.value = true;
    const fail = (message: string) => {
      if (job !== generation) return;
      worker?.terminate();
      worker = null;
      status.value = message;
      busy.value = false;
    };
    try {
      status.value = t.path ? "Preparing recording…" : t.render ? "Rendering the log…" : "Rendering selected layers…";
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
        close();
        return;
      }
      status.value = "Encoding…";
      const message: ReturnType<typeof encodeJob> & { compressedEncoder?: boolean; input?: ArrayBuffer } = encodeJob(t, preset, channels);
      if (compressedEncoder) message.compressedEncoder = true;
      if (localRecordingReader) {
        if (t.path) message.input = await localRecordingReader(t.path, reading.signal);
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
        downloadBlob(new Blob([data.bytes], { type: data.mime }), exportTitle(t.name, preset) + "." + data.extension, saveUrl);
        close();
      };
      worker.postMessage(message, channels || (message.input ? [message.input] : []));
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }

  return { target, format, status, busy, options, open, close, save };
}
export type ExportStore = ReturnType<typeof createExport>;
