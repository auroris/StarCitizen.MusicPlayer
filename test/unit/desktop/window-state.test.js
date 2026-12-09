import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadWindowState, saveWindowState, DEFAULTS } from "../../../desktop/window-state.ts";

test("window state persists bounds and drops off-screen positions", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sc-winstate-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "window-state.json");
  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];

  assert.deepEqual(await loadWindowState(file, displays), {
    ...DEFAULTS,
    maximized: false,
  });

  await saveWindowState(file, {
    x: 120,
    y: 80,
    width: 1400,
    height: 900,
    maximized: true,
  });
  assert.deepEqual(await loadWindowState(file, displays), {
    x: 120,
    y: 80,
    width: 1400,
    height: 900,
    maximized: true,
  });

  // Saved on a disconnected monitor: keep dimensions and maximized flag, drop x/y.
  await saveWindowState(file, {
    x: 3000,
    y: 100,
    width: 1100,
    height: 760,
    maximized: false,
  });
  assert.deepEqual(await loadWindowState(file, displays), {
    width: 1100,
    height: 760,
    maximized: false,
  });

  // Corrupt JSON falls back to defaults.
  await fs.writeFile(file, "{bad");
  assert.deepEqual(await loadWindowState(file, displays), {
    ...DEFAULTS,
    maximized: false,
  });
});
