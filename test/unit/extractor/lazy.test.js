import test from "node:test";
import assert from "node:assert/strict";
import { fetched, lazy } from "../../../extractor/lazy.ts";

test("a lazy value loads once and is shared", async () => {
  let loads = 0;
  const value = lazy(async () => ++loads);
  assert.equal(loads, 0);
  assert.deepEqual(await Promise.all([value(), value()]), [1, 1]);
  assert.equal(await value(), 1);
});

test("a failed load is tried again by the next call", async () => {
  let loads = 0;
  const value = lazy(() => {
    if (++loads === 1) throw Error("offline");
    return "decoder";
  });
  const first = [value(), value()];
  for (const call of first) await assert.rejects(call, { message: "offline" });
  assert.equal(await value(), "decoder");
  assert.equal(await value(), "decoder");
  assert.equal(loads, 2);
});

test("a fetched file must exist on the site", async () => {
  const ok = new Response("wasm");
  assert.equal(await fetched(Promise.resolve(ok), "missing"), ok);
  await assert.rejects(fetched(Promise.resolve(new Response("Not found", { status: 404 })), "The audio decoder is missing from this site."),
    { message: "The audio decoder is missing from this site." });
  await assert.rejects(fetched(Promise.reject(TypeError("network")), "missing"), TypeError);
});
