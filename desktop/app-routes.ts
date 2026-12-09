import path from "node:path";
import { APP_TYPES, ENCODER_DIR, cspFor } from "./http-policy.ts";
import { RENDERER_DIR, RENDERER_FILES } from "./renderer-files.ts";

// Pure routing for the scmusic://player protocol; main.ts does the fs/net work.
const APP_HOST = "player",
  APP_ORIGIN = "scmusic://" + APP_HOST;
// What the app serves: the renderer build's files and the encoder's two.
const APP_FILE = Object.freeze([...RENDERER_FILES, "encoder/ffmpeg-core.wasm", "encoder/ffmpeg-core.js"]);

// Throws URIError for malformed audio names and TypeError for unparsable URLs; see statusForError.
function resolveAppRequest(url: string, root: string) {
  const u = new URL(url);
  if (u.host !== APP_HOST) return { status: 404 };
  if (u.pathname.startsWith("/data/")) {
    // ?from=F&frames=N asks for those frames of the recording only.
    const piece = audioPiece(u.searchParams);
    if (piece === false) return { status: 400 };
    return { kind: "audio" as const, name: decodeURIComponent(u.pathname.slice(6)), ...(piece && { piece }) };
  }
  const file = u.pathname.slice(1) || "index.html";
  if (!APP_FILE.includes(file)) return { status: 404 };
  const target = file.startsWith("encoder/")
    ? path.join(root, ENCODER_DIR, path.basename(file))
    : path.join(root, RENDERER_DIR, file);
  return {
    kind: file.startsWith("encoder/") ? "file" as const : "renderer" as const,
    target,
    file,
    contentType: APP_TYPES[path.extname(file)],
    csp: cspFor(file),
  };
}

// The frames a recording request asks for: { from, frames }, null when it
// asks for the whole recording, false when the numbers make no sense.
function audioPiece(query: URLSearchParams) {
  if (!query.has("from") && !query.has("frames")) return null;
  const [from, frames] = ["from", "frames"].map((name) =>
    /^\d{1,10}$/.test(query.get(name) ?? "") ? Number(query.get(name)) : NaN,
  );
  return Number.isFinite(from) && frames > 0 ? { from, frames } : false;
}

function statusForError(error: unknown) {
  if (error instanceof URIError) return 400;
  if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "")) return 404;
  return 500;
}

function isAppUrl(url: unknown, origin = APP_ORIGIN) {
  return typeof url === "string" && url.startsWith(origin + "/");
}

// IPC is accepted only from the live window's main frame while it shows the app origin.
function isAppFrame(window: Electron.BrowserWindow | null, frame: Electron.WebFrameMain | null, origin = APP_ORIGIN) {
  return (
    !!window &&
    !window.isDestroyed() &&
    frame === window.webContents.mainFrame &&
    isAppUrl(frame?.url, origin)
  );
}

export {
  APP_HOST,
  APP_ORIGIN,
  APP_FILE,
  resolveAppRequest,
  statusForError,
  isAppUrl,
  isAppFrame,
};
