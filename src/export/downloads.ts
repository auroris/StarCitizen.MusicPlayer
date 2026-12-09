import { Player } from "../audio/engine.ts";
import { RANK } from "../audio/engine-ranks.ts";
import { ffmpegArgs } from "./encode-args.ts";

// What a recording is saved as: its own format, or WAV for the game's .wem
// (which the page decodes).
export interface DownloadSelection {
  name: string;
  path?: string | null;
  channels?: number;
  render?: () => Promise<ArrayBuffer[]>;
  segment?: import("../../types/player.d.ts").PlayableSegment | null;
  variants?: import("../../types/player.d.ts").Takes;
  mix?: import("../../types/player.d.ts").Mix;
  media?: Player["media"];
  nodes?: Player["nodes"];
  audio?: Player["audio"];
  settings?: Player["settings"];
  sync?: Player["sync"];
}
const extension = (path: string) => (path.endsWith(".wem") ? "wav" : path.split(".").pop()!);

// Format choices for a selection, as [preset, label]: the original file when
// there is one (else a WAV mix), then the encoded presets.
export function exportOptions(selection: DownloadSelection) {
  const suffix = (selection.channels ?? 0) > 2 || !selection.path ? " · stereo" : "";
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
export const originalFile = (selection: { path: string; name: string }) => ({
  url: "/data/" + selection.path,
  name: exportTitle(selection.name, "original") + "." + extension(selection.path),
});

export function exportTitle(name: string, preset: string) {
  const title = name.replaceAll(" · ", " - ");
  if (!preset.startsWith("mp3-")) return title;
  return title.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\x20-\x7e]/gu, "_");
}

// The encode worker's message: the ffmpeg job plus its input (a recording
// path, or two 48 kHz channel buffers).
export function encodeJob(selection: DownloadSelection, preset: string, channels: ArrayBuffer[] | null) {
  return {
    ...ffmpegArgs({ preset, path: selection.path ?? undefined, channelCount: selection.channels, title: exportTitle(selection.name, preset) }),
    path: selection.path,
    channels,
  };
}

export function download(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  document.body.append(a);
  a.click();
  a.remove();
}

// Saves a Blob through a short-lived object URL.
export function downloadBlob(blob: Blob, name: string, save = download) {
  const url = URL.createObjectURL(blob);
  save(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

let mixes = 0;
// The selection rendered as two 48 kHz channels, with the game state heard.
export async function mix(t: DownloadSelection) {
  if (!t.segment || !t.media) throw Error("No segment selected for export.");
  // On the listener's own store: what is decoded for playback is not decoded
  // again, and the rest is claimed for this mix alone, under its own owner.
  const owner = "mix" + ++mixes,
    renderer = new Player(t.media, t.nodes, t.audio, owner);
  // Render with the game state the listener is hearing.
  if (t.settings) renderer.settings = t.settings;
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
