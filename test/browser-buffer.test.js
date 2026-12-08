import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { quickLatin1 } from "../browser/latin1.js";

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
