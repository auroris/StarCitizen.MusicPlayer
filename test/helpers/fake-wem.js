// A made-up Wwise Vorbis recording: the structure of one, its packets not
// audio.
export const chunk = (tag, body) => {
  const head = Buffer.alloc(8);
  head.write(tag, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length & 1)]);
};

// A recording of `packets` packets of 10 bytes, each 1000 frames, with a seek
// point on every second packet from the third: frames 2000, 4000, …
export function recording({ packets = 12, frames = packets * 1000 - 300, extra = [] } = {}) {
  const setup = Buffer.concat([Buffer.from([4, 0]), Buffer.from("SETU")]);
  const body = Buffer.concat(Array.from({ length: packets }, (_, k) => Buffer.concat([Buffer.from([8, 0]), Buffer.alloc(8, k + 1)])));
  const points = [];
  for (let k = 2; k < packets; k += 2) points.push([k * 1000, setup.length + k * 10]);
  const table = Buffer.alloc(points.length * 4);
  points.forEach(([frame, offset], i) => {
    const [f0, o0] = points[i - 1] ?? [0, 0];
    table.writeUInt16LE(frame - f0, i * 4);
    table.writeUInt16LE(offset - o0, i * 4 + 2);
  });
  const fmt = Buffer.alloc(66);
  fmt.writeUInt16LE(0xffff, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(frames, 24);
  fmt.writeUInt32LE(table.length, 40);
  fmt.writeUInt32LE(table.length + setup.length, 44);
  const chunks = Buffer.concat([chunk("fmt ", fmt), ...extra, chunk("data", Buffer.concat([table, setup, body]))]);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(chunks.length + 4, 4);
  head.write("WAVE", 8, "latin1");
  return Buffer.concat([head, chunks]);
}
