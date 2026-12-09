import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { aesCbcDecryptor } from "../../../browser/aes.ts";
import { unpackEntry } from "../../../extractor/archive-entry.ts";
import { encrypt } from "../../helpers/p4k-builder.js";
import { ENTRY_KEY } from "../../../extractor/archive-entry.ts";

const KEY = Buffer.from(ENTRY_KEY, "hex");

// Node's AES-128-CBC with an all-zero vector and no padding of its own.
function node(key, data, decipher = true) {
  const aes = (decipher ? createDecipheriv : createCipheriv)("aes-128-cbc", key, Buffer.alloc(16));
  aes.setAutoPadding(false);
  return Buffer.concat([aes.update(data), aes.final()]);
}

test("one block decrypts to the standard's worked example", () => {
  // FIPS 197, appendix C.1.
  const key = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex"),
    cipher = Buffer.from("69c4e0d86a7b0430d8cdb78070b4c55a", "hex");
  assert.equal(Buffer.from(aesCbcDecryptor(key)(cipher)).toString("hex"), "00112233445566778899aabbccddeeff");
});

test("data of every length decrypts as Node's AES decrypts it", () => {
  const decrypt = aesCbcDecryptor(KEY);
  for (const blocks of [0, 1, 2, 3, 4, 5, 15, 16, 17, 63, 64, 65, 255, 1000, 4096]) {
    const data = randomBytes(blocks * 16);
    const plain = decrypt(data);
    assert.ok(plain instanceof Uint8Array);
    assert.deepEqual(Buffer.from(plain), node(KEY, data), blocks + " blocks");
  }
  // Bytes of every value in every position, chained block to block.
  const every = Buffer.alloc(256 * 16);
  for (let i = 0; i < every.length; i++) every[i] = (i * 17 + (i >> 4) * 3) & 255;
  assert.deepEqual(Buffer.from(decrypt(every)), node(KEY, every));
  // What Node encrypts comes back, and other keys give their own answers.
  const text = Buffer.from("soundbank bytes ".repeat(40));
  assert.deepEqual(Buffer.from(decrypt(node(KEY, text, false))), text);
  for (let round = 0; round < 20; round++) {
    const key = randomBytes(16), data = randomBytes(16 * (1 + round * 7));
    assert.deepEqual(Buffer.from(aesCbcDecryptor(key)(data)), node(key, data), key.toString("hex"));
  }
});

test("data longer than the module holds at a time is decrypted across the seams", () => {
  const decrypt = aesCbcDecryptor(KEY);
  const MIB = 1024 * 1024;
  for (const length of [MIB - 16, MIB, MIB + 16, 2 * MIB, 2 * MIB + 48, 3 * MIB + 16 * 1000]) {
    const data = randomBytes(length);
    assert.ok(Buffer.from(decrypt(data)).equals(node(KEY, data)), length + " bytes");
  }
});

test("each call starts afresh, whatever was decrypted before or beside it", () => {
  const decrypt = aesCbcDecryptor(KEY),
    other = aesCbcDecryptor(Buffer.alloc(16, 7));
  const a = randomBytes(160), b = randomBytes(48);
  const first = Buffer.from(decrypt(a));
  // Another key's decryptor has a memory of its own.
  assert.deepEqual(Buffer.from(other(b)), node(Buffer.alloc(16, 7), b));
  assert.deepEqual(Buffer.from(decrypt(b)), node(KEY, b));
  assert.deepEqual(Buffer.from(decrypt(a)), first);
  // The data is left as it was, and may be a view into a larger buffer.
  const whole = Buffer.concat([randomBytes(5), a, randomBytes(9)]);
  const copy = Buffer.from(whole);
  assert.deepEqual(Buffer.from(decrypt(whole.subarray(5, 165))), first);
  assert.deepEqual(whole, copy);
  assert.deepEqual(Buffer.from(decrypt(new Uint8Array(a))), first);
});

test("data that is not whole blocks, or a key of another length, is refused", () => {
  const decrypt = aesCbcDecryptor(KEY);
  for (const length of [1, 15, 17, 31, 1000]) assert.throws(() => decrypt(Buffer.alloc(length)), /whole blocks of 16 bytes/);
  for (const length of [0, 15, 17, 24, 32]) assert.throws(() => aesCbcDecryptor(Buffer.alloc(length)), /key of 16 bytes/);
});

test("the archive's encrypted entries unpack through it as they do through Node's AES", () => {
  const decrypt = aesCbcDecryptor(KEY);
  const web = (bytes) => Buffer.from(decrypt(bytes));
  const inflate = (bytes, size) => zlib.zstdDecompressSync(bytes, { maxOutputLength: Math.max(1, size) });
  const xml = Buffer.from("<ATLConfig>" + "<ATLTrigger atl_name=\"Play_Music\"/>".repeat(300) + "</ATLConfig>");
  // Packed then encrypted, with the padding the archive leaves after the frames.
  const packed = encrypt(zlib.zstdCompressSync(xml));
  assert.deepEqual(unpackEntry(packed, { size: xml.length, method: 100, encrypted: true }, web, inflate), xml);
  // Encrypted as it is, and a slice of it, as a bank's embedded recording is.
  const stored = encrypt(xml);
  assert.deepEqual(unpackEntry(stored, { size: xml.length, method: 0, encrypted: true }, web, inflate), xml);
  assert.deepEqual(
    unpackEntry(stored, { size: xml.length, method: 0, encrypted: true, start: 11, length: 36 }, web, inflate),
    xml.subarray(11, 47));
});
