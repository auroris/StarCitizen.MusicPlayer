const path = require("node:path");
const { APP_TYPES, ENCODER_DIR, cspFor } = require("./http-policy.cjs");

// Pure routing for the scmusic://player protocol; main.cjs does the fs/net work.
const APP_HOST = "player",
  APP_ORIGIN = "scmusic://" + APP_HOST;
const APP_FILE = /^(?:[\w-]+\.(?:html|js|css)|ui\/[\w-]+\.js|encoder\/ffmpeg-core\.(?:wasm|js))$/;

// Throws URIError for malformed audio names and TypeError for unparsable URLs; see statusForError.
function resolveAppRequest(url, root) {
  const u = new URL(url);
  if (u.host !== APP_HOST) return { status: 404 };
  if (u.pathname.startsWith("/data/")) {
    // ?from=F&frames=N asks for those frames of the recording only.
    const piece = audioPiece(u.searchParams);
    if (piece === false) return { status: 400 };
    return { kind: "audio", name: decodeURIComponent(u.pathname.slice(6)), ...(piece && { piece }) };
  }
  const file = u.pathname.slice(1) || "index.html";
  if (file !== "music-engine-defaults.json" && !APP_FILE.test(file)) return { status: 404 };
  const target = file.startsWith("encoder/")
    ? path.join(root, ENCODER_DIR, path.basename(file))
    : path.join(root, "public", file);
  return {
    kind: "file",
    target,
    file,
    contentType: APP_TYPES[path.extname(file)],
    csp: cspFor(file),
  };
}

// The frames a recording request asks for: { from, frames }, null when it
// asks for the whole recording, false when the numbers make no sense.
function audioPiece(query) {
  if (!query.has("from") && !query.has("frames")) return null;
  const [from, frames] = ["from", "frames"].map((name) =>
    /^\d{1,10}$/.test(query.get(name) ?? "") ? Number(query.get(name)) : NaN,
  );
  return Number.isFinite(from) && frames > 0 ? { from, frames } : false;
}

function statusForError(error) {
  if (error instanceof URIError) return 400;
  if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return 404;
  return 500;
}

function isAppUrl(url, origin = APP_ORIGIN) {
  return typeof url === "string" && url.startsWith(origin + "/");
}

// IPC is accepted only from the live window's main frame while it shows the app origin.
function isAppFrame(window, frame, origin = APP_ORIGIN) {
  return (
    !!window &&
    !window.isDestroyed() &&
    frame === window.webContents.mainFrame &&
    isAppUrl(frame?.url, origin)
  );
}

module.exports = {
  APP_HOST,
  APP_ORIGIN,
  APP_FILE,
  resolveAppRequest,
  statusForError,
  isAppUrl,
  isAppFrame,
};
