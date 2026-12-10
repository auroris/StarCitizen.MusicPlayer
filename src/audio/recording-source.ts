type RecordingReader = (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>;
export type AudioPiece = { bytes: ArrayBuffer; piece?: { start: number; frames: number; total: number } };
export type PieceReader = (path: string, from: number, frames: number, signal?: AbortSignal) => Promise<AudioPiece>;

export let localRecordingReader: RecordingReader | null;
export function setLocalRecordingReader(read: RecordingReader | null) {
  localRecordingReader = read;
}

// A recording's file as the server has it.
export async function fetchRecording(path: string, signal?: AbortSignal) {
  const response = await fetch("/data/" + path, { signal });
  if (!response.ok) throw Error("Missing audio: " + path);
  return response.arrayBuffer();
}

// A whole recording in a form the browser plays: WAV, or Ogg as it is.
export async function recordingBytes(path: string, signal?: AbortSignal) {
  return localRecordingReader ? localRecordingReader(path, signal) : fetchRecording(path, signal);
}

export async function recordingBlob(path: string, signal?: AbortSignal) {
  return new Blob([await recordingBytes(path, signal)], { type: path.endsWith(".ogg") ? "audio/ogg" : "audio/wav" });
}

// ── Pieces ───────────────────────────────────────────────────────────────
// A source that can decode part of a recording is asked for it piece by
// piece: read(path, from, frames, signal) → { bytes, piece }, a 16-bit WAV of
// those frames and where they are ({ start, frames, total }). Without `piece`
// the bytes are the whole recording, still encoded. `lanes` is how many
// requests the source works on at once.
export let pieceSource: { read: PieceReader; lanes: number } | null = null;
export function setPieceReader(read: PieceReader | null, lanes = 1) {
  pieceSource = read ? { read, lanes } : null;
}

// The desktop app decodes pieces behind its /data/ route.
export async function fetchPiece(path: string, from: number, frames: number, signal?: AbortSignal): Promise<AudioPiece> {
  const response = await fetch("/data/" + path + "?from=" + from + "&frames=" + frames, { signal });
  if (!response.ok) throw Error("Missing audio: " + path);
  const [start, count, total] = (response.headers.get("X-Audio-Piece") ?? "").split(" ").map(Number);
  const bytes = await response.arrayBuffer();
  return Number.isFinite(total) ? { bytes, piece: { start, frames: count, total } } : { bytes };
}

// Frames [from, from + frames) of a recording, or all of it where the source
// cannot cut recordings (an exported catalog's files).
export async function readPiece(path: string, from: number, frames: number, signal?: AbortSignal): Promise<AudioPiece> {
  if (pieceSource) return pieceSource.read(path, from, frames, signal);
  return { bytes: await recordingBytes(path, signal) };
}
