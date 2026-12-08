// AES-128 in CBC mode, decryption only: what the game's archive encrypts its
// entries with, under one fixed key and an all-zero initial vector. The web
// player's archive worker runs it on every encrypted entry it reads, at once,
// where the browser's own AES (crypto.subtle) answers only later with a
// promise, which the index cannot wait for mid-read.
//
//   const decrypt = aesCbcDecryptor(key);     // the key's schedule, made once
//   const plain = decrypt(bytes);             // a new Uint8Array, as long
//
// The work on each block is a small WebAssembly function, put together here
// from its instructions when first wanted: no compiler builds it and no file
// carries it. Script does the same work a third as fast, and is slowest of
// all on the first few hundred calls, which is all a run of small encrypted
// files ever makes. It keeps no secret (the key ships with every copy of the
// game), so it is written for speed alone: the usual four tables, a block's
// four words in local variables. test/aes.test.js checks it against Node's.

// The S-box and its inverse, by the usual walk through the field's powers.
const SBOX = new Uint8Array(256),
  INVERSE = new Uint8Array(256);
{
  const left = (value, by) => ((value << by) | (value >>> (8 - by))) & 255;
  let p = 1,
    q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 128 ? 0x1b : 0)) & 255;
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 255;
    if (q & 128) q ^= 9;
    const s = q ^ left(q, 1) ^ left(q, 2) ^ left(q, 3) ^ left(q, 4) ^ 0x63;
    SBOX[p] = s;
    INVERSE[s] = p;
  } while (p !== 1);
  SBOX[0] = 0x63;
  INVERSE[0x63] = 0;
}

// A byte times another in the field.
function times(a, b) {
  let product = 0;
  for (; b; b >>>= 1) {
    if (b & 1) product ^= a;
    a = (a << 1) ^ (a & 128 ? 0x11b : 0);
  }
  return product;
}

// A round's work on one byte, per position in its word: the inverse S-box,
// then the inverse of the column mix. Words here have their first byte
// lowest, as WebAssembly reads them from memory.
const TABLES = [0, 1, 2, 3].map(() => new Int32Array(256));
for (let x = 0; x < 256; x++) {
  const s = INVERSE[x];
  const word = times(s, 14) | (times(s, 9) << 8) | (times(s, 13) << 16) | (times(s, 11) << 24);
  TABLES.forEach((table, position) => (table[x] = (word << (8 * position)) | (word >>> (32 - 8 * position))));
}
const byte = (word, position) => (word >>> (8 * position)) & 255;

// The eleven round keys for decryption: the encryption schedule in reverse,
// the nine middle ones passed through the inverse column mix so that a round
// is four table look-ups and a round key.
function schedule(key) {
  const keys = new Int32Array(44);
  for (let i = 0; i < 4; i++)
    keys[i] = key[4 * i] | (key[4 * i + 1] << 8) | (key[4 * i + 2] << 16) | (key[4 * i + 3] << 24);
  for (let i = 4, round = 1; i < 44; i++) {
    let word = keys[i - 1];
    if (i % 4 === 0) {
      word = SBOX[byte(word, 1)] | (SBOX[byte(word, 2)] << 8) | (SBOX[byte(word, 3)] << 16) | (SBOX[byte(word, 0)] << 24);
      word ^= round;
      round = times(round, 2);
    }
    keys[i] = keys[i - 4] ^ word;
  }
  const reversed = new Int32Array(44);
  for (let round = 0; round <= 10; round++)
    for (let i = 0; i < 4; i++) {
      const word = keys[4 * (10 - round) + i];
      reversed[4 * round + i] = round === 0 || round === 10
        ? word
        : TABLES[0][SBOX[byte(word, 0)]] ^ TABLES[1][SBOX[byte(word, 1)]] ^
          TABLES[2][SBOX[byte(word, 2)]] ^ TABLES[3][SBOX[byte(word, 3)]];
    }
  return reversed;
}

// Where things are in the module's memory.
const TABLE = [0, 1024, 2048, 3072], // the four tables, 256 words each
  INVERSES = 4096, // the inverse S-box, 256 bytes
  KEYS = 4352, // the round keys, 44 words
  BEFORE = 4528, // the block before the next one: the chain between calls
  DATA = 8192, // what is being decrypted, in place
  ROOM = 1024 * 1024, // as much of it as is there at a time
  PAGES = Math.ceil((DATA + ROOM) / 65536);

// The module's bytes: one function, decrypt(at, length), that decrypts
// `length` bytes (whole blocks) of memory in place from `at`, starting from
// the block at BEFORE and leaving the last block it read there.
function assemble() {
  const unsigned = (value) => {
    const out = [];
    do {
      const low = value & 127;
      value >>>= 7;
      out.push(value ? low | 128 : low);
    } while (value);
    return out;
  };
  const signed = (value) => {
    const out = [];
    for (;;) {
      const low = value & 127;
      value >>= 7;
      if ((value === 0 && !(low & 64)) || (value === -1 && low & 64)) return [...out, low];
      out.push(low | 128);
    }
  };
  const get = (local) => [0x20, local],
    set = (local) => [0x21, local],
    number = (value) => [0x41, ...signed(value)],
    word = (offset) => [0x28, 2, ...unsigned(offset)], // i32.load
    wordAt = (address) => [...number(0), ...word(address)],
    one = (offset) => [0x2d, 0, ...unsigned(offset)], // i32.load8_u
    store = (offset) => [0x36, 2, ...unsigned(offset)],
    ADD = 0x6a, AND = 0x71, OR = 0x72, XOR = 0x73, SHL = 0x74, SHR = 0x76;
  // Locals: the two parameters, then where the data ends, the block as read
  // (C), the state (S), the state after a round (T) and the block before (P).
  const AT = 0, LENGTH = 1, END = 2, C = 3, S = 7, T = 11, P = 15;
  // Four times byte `position` of a local: where its entry lies in a table.
  const entry = (local, position) => position
    ? [...get(local), ...number(8 * position - 2), SHR, ...number(1020), AND]
    : [...get(local), ...number(2), SHL, ...number(1020), AND];
  const part = (local, position) => position === 3
    ? [...get(local), ...number(24), SHR]
    : [...get(local), ...(position ? [...number(8 * position), SHR] : []), ...number(255), AND];
  // In column j, byte 0 comes from that column, byte 1 from the one three on,
  // byte 2 from two on and byte 3 from the next: the row shift, undone.
  const from = (j, position) => S + ((j + (4 - position)) % 4);
  const code = [];
  for (let j = 0; j < 4; j++) code.push(...wordAt(BEFORE + 4 * j), ...set(P + j));
  code.push(...get(AT), ...get(LENGTH), ADD, ...set(END));
  code.push(0x02, 0x40, 0x03, 0x40); // block, loop
  code.push(...get(AT), ...get(END), 0x4f, 0x0d, 1); // at >= end: out
  for (let j = 0; j < 4; j++) code.push(...get(AT), ...word(4 * j), ...set(C + j));
  for (let j = 0; j < 4; j++) code.push(...get(C + j), ...wordAt(KEYS + 4 * j), XOR, ...set(S + j));
  for (let round = 1; round < 10; round++) {
    for (let j = 0; j < 4; j++) {
      code.push(...entry(from(j, 0), 0), ...word(TABLE[0]));
      for (let position = 1; position < 4; position++)
        code.push(...entry(from(j, position), position), ...word(TABLE[position]), XOR);
      code.push(...wordAt(KEYS + 16 * round + 4 * j), XOR, ...set(T + j));
    }
    for (let j = 0; j < 4; j++) code.push(...get(T + j), ...set(S + j));
  }
  // The last round has no column mix: the inverse S-box alone, then the
  // round key and the block before.
  for (let j = 0; j < 4; j++) {
    code.push(...get(AT), ...part(from(j, 0), 0), ...one(INVERSES));
    for (let position = 1; position < 4; position++)
      code.push(...part(from(j, position), position), ...one(INVERSES), ...number(8 * position), SHL, OR);
    code.push(...wordAt(KEYS + 160 + 4 * j), XOR, ...get(P + j), XOR, ...store(4 * j));
  }
  for (let j = 0; j < 4; j++) code.push(...get(C + j), ...set(P + j));
  code.push(...get(AT), ...number(16), ADD, ...set(AT), 0x0c, 0, 0x0b, 0x0b); // on to the next; end loop, block
  for (let j = 0; j < 4; j++) code.push(...number(0), ...get(P + j), ...store(BEFORE + 4 * j));
  code.push(0x0b);

  const list = (items) => [...unsigned(items.length), ...items.flat()],
    section = (id, content) => [id, ...unsigned(content.length), ...content],
    named = (text) => [...unsigned(text.length), ...[...text].map((c) => c.charCodeAt(0))];
  const body = [...list([[17, 0x7f]]), ...code]; // seventeen locals, all i32
  return Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list([[0x60, ...list([[0x7f], [0x7f]]), ...list([])]])), // (i32, i32) with no result
    ...section(3, list([[0]])),
    ...section(5, list([[0, ...unsigned(PAGES)]])),
    ...section(7, list([[...named("memory"), 2, 0], [...named("decrypt"), 0, 0]])),
    ...section(10, list([[...unsigned(body.length), ...body]])),
  ]);
}

let compiled;

export function aesCbcDecryptor(key) {
  if (key.length !== 16) throw Error("AES-128 takes a key of 16 bytes");
  compiled ??= new WebAssembly.Module(assemble());
  const { memory, decrypt } = new WebAssembly.Instance(compiled).exports;
  const bytes = new Uint8Array(memory.buffer),
    words = new Int32Array(memory.buffer, 0, (DATA / 4) | 0);
  TABLES.forEach((table, position) => words.set(table, TABLE[position] / 4));
  bytes.set(INVERSE, INVERSES);
  words.set(schedule(key), KEYS / 4);
  return (data) => {
    const length = data.length;
    if (length % 16) throw Error("Encrypted data is not whole blocks of 16 bytes");
    const plain = new Uint8Array(length);
    bytes.fill(0, BEFORE, BEFORE + 16);
    for (let at = 0; at < length; at += ROOM) {
      const count = Math.min(ROOM, length - at);
      bytes.set(data.subarray(at, at + count), DATA);
      decrypt(DATA, count);
      plain.set(bytes.subarray(DATA, DATA + count), at);
    }
    return plain;
  };
}
