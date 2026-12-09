import test from "node:test";
import assert from "node:assert/strict";
import { railFill, railMoved, railText } from "./model.ts";

test("a parameter rail shows four significant digits and paints up to where the music is", () => {
  assert.equal(railText(0.123456), "0.1235");
  assert.equal(railText(80), "80");
  assert.equal(railFill(0.4, 0, 2), "20% 3px, 100% 3px");
  assert.equal(railFill(5, 0, 2), "100% 3px, 100% 3px");
  assert.equal(railFill(1, 1, 1), "0% 3px, 100% 3px");
});

test("a rail has moved once it shifts or resizes by more than half a pixel", () => {
  assert.equal(railMoved({ left: 10, width: 100 }, { left: 10.4, width: 100.5 }), false);
  assert.equal(railMoved({ left: 10, width: 100 }, { left: 11, width: 100 }), true);
  assert.equal(railMoved({ left: 10, width: 100 }, { left: 10, width: 90 }), true);
});
