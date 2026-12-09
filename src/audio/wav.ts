const HEADER = 58, // bytes before the samples
  BLOCK = 2 * 4; // bytes a stereo frame of 32-bit floats takes

// A RIFF file's sizes are 32-bit: the RIFF chunk's (all after its first
// eight bytes) must fit, or it wraps and the file is corrupt.
export const wavFits = (frames: number) => HEADER - 8 + frames * BLOCK <= 0xffffffff;

// Why a WAV of `frames` cannot be written: the longest one that can be, at
// `sampleRate`, and what to choose instead.
export function wavTooLong(frames: number, sampleRate = 48000) {
  const most = Math.floor((0xffffffff - (HEADER - 8)) / BLOCK),
    minutes = Math.floor(most / sampleRate / 60);
  return Error(
    "This export is too long for a WAV file (" + Math.round(frames / sampleRate / 60) + " min; a WAV holds at most " +
      Math.floor(minutes / 60) + " h " + (minutes % 60) + " min). Choose an MP3 or Ogg format instead.",
  );
}

// Builds a 32-bit IEEE float stereo RIFF/WAVE file without loading FFmpeg WASM.
// One too long for RIFF's 32-bit sizes is refused (wavTooLong).
export function encodeFloat32Wav(left: Float32Array, right: Float32Array, sampleRate = 48000) {
  const frames = Math.min(left.length, right.length);
  if (!wavFits(frames)) throw wavTooLong(frames, sampleRate);
  const channels = 2;
  const bytesPerSample = 4;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buffer = new ArrayBuffer(HEADER + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, HEADER - 8 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 18, true);
  view.setUint16(20, 3, true); // IEEE float
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 32, true);
  view.setUint16(36, 0, true); // cbSize
  writeAscii(38, "fact");
  view.setUint32(42, 4, true);
  view.setUint32(46, frames, true);
  writeAscii(50, "data");
  view.setUint32(54, dataBytes, true);
  for (let i = 0; i < frames; i++) {
    view.setFloat32(HEADER + i * blockAlign, left[i], true);
    view.setFloat32(HEADER + 4 + i * blockAlign, right[i], true);
  }
  return new Uint8Array(buffer);
}
