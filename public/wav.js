// Builds a 32-bit IEEE float stereo RIFF/WAVE file without loading FFmpeg WASM.
export function encodeFloat32Wav(left, right, sampleRate = 48000) {
  const frames = Math.min(left.length, right.length);
  const channels = 2;
  const bytesPerSample = 4;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buffer = new ArrayBuffer(58 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i++)
      view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 50 + dataBytes, true);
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
    view.setFloat32(58 + i * blockAlign, left[i], true);
    view.setFloat32(62 + i * blockAlign, right[i], true);
  }
  return new Uint8Array(buffer);
}
