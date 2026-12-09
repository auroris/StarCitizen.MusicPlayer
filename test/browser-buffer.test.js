import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { quickLatin1, latin1, windows1252 } from "../browser/latin1.js";

// The web player's Buffer is the buffer package's (under Node, "buffer/";
// plain "buffer" is Node's own), with latin1 strings made faster.
const { Buffer: Packaged } = createRequire(import.meta.url)("buffer/");
const packaged = Packaged.prototype.toString;

test("the web player's latin1 strings are the buffer package's, made faster", (t) => {
  t.after(quickLatin1(Packaged));
  assert.notEqual(Packaged.prototype.toString, packaged);

  // Every byte value, over more than two chunks of the fast path.
  const bytes = Packaged.alloc(20000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + (i >> 8)) & 255;
  const view = bytes.subarray(3, 19000); // a view with an offset of its own
  const ranges = [[], [0], [5, 9], [0, 8192], [1, 8193], [8191, 16385], [-5, 10], [10, 5], [19000], [0, 99999],
    [undefined, 0], [0, -1], [20001], [16384, 16384]];
  for (const buffer of [bytes, view, Packaged.alloc(0)])
    for (const range of ranges)
      for (const encoding of ["latin1", "binary"])
        assert.equal(buffer.toString(encoding, ...range), packaged.call(buffer, encoding, ...range),
          `${buffer.length} bytes, ${encoding} ${JSON.stringify(range)}`);
  assert.equal(bytes.toString("latin1").length, 20000);
  assert.equal(bytes.toString("latin1", 255, 256), "ù");

  // Every other encoding is left to the package.
  const text = Packaged.from("Sounds/wwise/Müsic\u{1F3B5}.wem");
  for (const args of [[], ["utf8"], ["utf8", 3, 9], ["ascii", 0, 4], ["hex"], ["base64"], ["LATIN1", 2, 6]])
    assert.equal(text.toString(...args), packaged.apply(text, args), JSON.stringify(args));
  assert.throws(() => text.toString("nonsense"), /Unknown encoding/);
});

test("undoing it gives the package its own toString back", () => {
  const undo = quickLatin1(Packaged);
  undo();
  assert.equal(Packaged.prototype.toString, packaged);
});

// Node's own Buffer is the reference for latin1: each byte its own code point.
const reference = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("latin1");

test("latin1 strings from the windows-1252 decoder are exactly Latin-1, for all 256 bytes", () => {
  const decoding = windows1252();
  assert.ok(decoding, "this runtime's windows-1252 decoder has the shape the fast path needs");
  assert.equal(decoding.back.size, 27); // 0x80-0x9F less 0x81, 0x8D, 0x8F, 0x90, 0x9D
  for (const [char, byte] of decoding.back) {
    assert.ok(char.charCodeAt(0) > 0xff);
    assert.ok(byte.charCodeAt(0) >= 0x80 && byte.charCodeAt(0) <= 0x9f);
  }

  const every = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (const decode of [decoding, null]) {
    assert.equal(latin1(every, decode), reference(every));
    // Each byte alone, and each beside ASCII on both sides.
    for (let byte = 0; byte < 256; byte++) {
      const alone = Uint8Array.of(byte),
        among = Uint8Array.of(0x3c, byte, 0x3e, byte, byte);
      assert.equal(latin1(alone, decode), String.fromCharCode(byte), `byte ${byte}`);
      assert.equal(latin1(among, decode), reference(among), `byte ${byte} among others`);
    }
  }
  // Plain ASCII, as most XML is, and a long run of the remapped bytes.
  const ascii = new TextEncoder().encode("<Music name=\"Combat\"/>".repeat(1000)),
    high = Uint8Array.from({ length: 50000 }, (_, i) => 0x80 + (i % 32));
  for (const bytes of [ascii, high, new Uint8Array(0)]) {
    assert.equal(latin1(bytes), reference(bytes));
    assert.equal(latin1(bytes, null), reference(bytes));
  }
});

test("a windows-1252 decoder of another shape is not used", (t) => {
  const Native = globalThis.TextDecoder;
  t.after(() => (globalThis.TextDecoder = Native));
  // One that maps a byte to another Latin-1 character could not be undone.
  globalThis.TextDecoder = class {
    decode(bytes) {
      return new Native("windows-1252").decode(bytes).replace("\u20ac", "\xa0");
    }
  };
  assert.equal(windows1252(), null);
  // Nor one that maps two bytes to the same character.
  globalThis.TextDecoder = class {
    decode(bytes) {
      return new Native("windows-1252").decode(bytes).replace("\u201a", "\u20ac");
    }
  };
  assert.equal(windows1252(), null);
  // Nor none at all.
  globalThis.TextDecoder = class {
    constructor() {
      throw new RangeError("unsupported");
    }
  };
  assert.equal(windows1252(), null);
});
