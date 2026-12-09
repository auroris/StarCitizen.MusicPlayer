import test from "node:test";
import assert from "node:assert/strict";
import { MODULES, sourceHash } from "../../../extractor/build-wasm.ts";

// The WebAssembly the players load is built from extractor/*.c by
// `npm run build:wasm` and committed. A source changed without that build
// would leave the players running the old code.
test("each committed WebAssembly module was built from its source as it is now", async () => {
  for (const name of MODULES) {
    const { source } = await import(`../../../extractor/${name}-wasm.ts`);
    assert.equal(source, sourceHash(name), `extractor/${name}.c has changed since its build: run npm run build:wasm`);
  }
});
