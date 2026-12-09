// Times the web worker's AES-128-CBC decryption (browser/aes.js) by entry
// size, beside Node's own, which is the desktop app's: the time of one call,
// and how many megabytes a second that is.
//
//   node test/perf/aes.js
//
// Most encrypted entries the index reads are small XML files, so the first
// rows matter as much as the last: there it is what one call costs, not how
// fast the blocks go.
import crypto from "node:crypto";
import { aesCbcDecryptor } from "../../browser/aes.ts";
import { MB } from "./common.js";
import { ENTRY_KEY } from "../../extractor/archive-entry.ts";

const key = Buffer.from(ENTRY_KEY, "hex");
const worker = aesCbcDecryptor(key);
const native = (data) => {
  const aes = crypto.createDecipheriv("aes-128-cbc", key, Buffer.alloc(16));
  aes.setAutoPadding(false);
  return Buffer.concat([aes.update(data), aes.final()]);
};

// The least time of one call, over three rounds of as many calls as make
// 16 MB (three at least, 200,000 at most).
function timed(decrypt, data) {
  const calls = Math.max(3, Math.min(200000, Math.floor((16 * MB) / data.length)));
  let least = Infinity;
  for (let round = 0; round < 3; round++) {
    const from = performance.now();
    for (let i = 0; i < calls; i++) decrypt(data);
    least = Math.min(least, (performance.now() - from) / calls);
  }
  return `${(least * 1000).toFixed(1).padStart(9)} us a call ${(data.length / MB / (least / 1000)).toFixed(0).padStart(6)} MB/s`;
}

console.log("    bytes | the web worker's                 | Node's own");
for (const size of [16, 64, 256, 1024, 4096, 16384, 65536, MB, 16 * MB]) {
  const data = crypto.randomBytes(size);
  if (!Buffer.from(worker(data)).equals(native(data))) throw Error("The two decrypt " + size + " bytes differently");
  console.log(String(size).padStart(9), "|", timed(worker, data), "|", timed(native, data));
}
