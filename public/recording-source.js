export let localRecordingReader;
export function setLocalRecordingReader(read) {
  localRecordingReader = read;
}

export async function recordingBytes(path) {
  if (localRecordingReader) return localRecordingReader(path);
  const response = await fetch("/data/" + path);
  if (!response.ok) throw Error("Missing audio: " + path);
  return response.arrayBuffer();
}

export async function recordingBlob(path) {
  return new Blob([await recordingBytes(path)], { type: path.endsWith(".ogg") ? "audio/ogg" : "audio/wav" });
}
