import fs from "node:fs";
import { atomicWriteSync } from "./atomic-write.ts";

const DEFAULTS = { width: 1240, height: 840 };
const MIN_WIDTH = 560;
const MIN_HEIGHT = 400;

type Bounds = Electron.Rectangle;
type WindowState = Pick<Bounds, "width" | "height"> & Partial<Pick<Bounds, "x" | "y">> & { maximized: boolean };
function validRect(bounds: WindowState) {
  return (
    bounds &&
    typeof bounds === "object" &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width >= MIN_WIDTH &&
    bounds.height >= MIN_HEIGHT
  );
}

function visibleOn(bounds: Bounds, displays: Pick<Electron.Display, "workArea">[]) {
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return false;
  if (!Array.isArray(displays) || !displays.length) return true;
  // Require at least a 100x60 region of the window to sit on some work area.
  return displays.some(({ workArea: area }) => {
    if (!area) return false;
    const overlapX =
      Math.min(bounds.x + bounds.width, area.x + area.width) -
      Math.max(bounds.x, area.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, area.y + area.height) -
      Math.max(bounds.y, area.y);
    return overlapX >= 100 && overlapY >= 60 && bounds.y >= area.y - 20;
  });
}

async function loadWindowState(file: string, displays: Pick<Electron.Display, "workArea">[] = []): Promise<WindowState> {
  try {
    const raw = JSON.parse(await fs.promises.readFile(file, "utf8"));
    if (!validRect(raw)) return { ...DEFAULTS, maximized: false };
    const state: WindowState = {
      width: Math.round(raw.width),
      height: Math.round(raw.height),
      maximized: Boolean(raw.maximized),
    };
    const display = displays.find(display => visibleOn(raw, [display])) ?? displays[0];
    if (display?.workArea) {
      state.width = Math.min(state.width, display.workArea.width);
      state.height = Math.min(state.height, display.workArea.height);
    }
    if (visibleOn({ ...raw, ...state }, displays)) {
      state.x = Math.round(raw.x);
      state.y = Math.round(raw.y);
    }
    return state;
  } catch {
    return { ...DEFAULTS, maximized: false };
  }
}

function saveWindowState(file: string, state: WindowState) {
  if (!validRect(state)) return;
  const payload = {
    width: Math.round(state.width),
    height: Math.round(state.height),
    maximized: Boolean(state.maximized),
    ...(state.x !== undefined && Number.isFinite(state.x) && state.y !== undefined && Number.isFinite(state.y)
      ? { x: Math.round(state.x), y: Math.round(state.y) }
      : {}),
  };
  atomicWriteSync(file, JSON.stringify(payload));
}

export { loadWindowState, saveWindowState, DEFAULTS };
