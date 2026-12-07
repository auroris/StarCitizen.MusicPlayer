const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULTS = { width: 1240, height: 840 };
const MIN_WIDTH = 560;
const MIN_HEIGHT = 400;

function validRect(bounds) {
  return (
    bounds &&
    typeof bounds === "object" &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width >= MIN_WIDTH &&
    bounds.height >= MIN_HEIGHT
  );
}

function visibleOn(bounds, displays) {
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

async function loadWindowState(file, displays = []) {
  try {
    const raw = JSON.parse(await fs.promises.readFile(file, "utf8"));
    if (!validRect(raw)) return { ...DEFAULTS, maximized: false };
    const state = {
      width: Math.round(raw.width),
      height: Math.round(raw.height),
      maximized: Boolean(raw.maximized),
    };
    if (visibleOn(raw, displays)) {
      state.x = Math.round(raw.x);
      state.y = Math.round(raw.y);
    }
    return state;
  } catch {
    return { ...DEFAULTS, maximized: false };
  }
}

function saveWindowState(file, state) {
  if (!validRect(state)) return;
  const payload = {
    width: Math.round(state.width),
    height: Math.round(state.height),
    maximized: Boolean(state.maximized),
    ...(Number.isFinite(state.x) && Number.isFinite(state.y)
      ? { x: Math.round(state.x), y: Math.round(state.y) }
      : {}),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, file);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}

module.exports = { loadWindowState, saveWindowState, DEFAULTS };
