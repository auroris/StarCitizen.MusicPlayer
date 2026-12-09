import path from "node:path";
import { DECODER_FILES, ENCODER_DIR, ENCODER_FILES } from "./desktop/http-policy.ts";
import { RENDERER_FILES } from "./desktop/renderer-files.ts";

// Pure request routing for server.ts; realpath containment and stat stay in the handler.
export const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;
export const DATA_FILE =
  /^(?:[\w-]+\.json|audio\/[\w-]+\.(?:wem|flac|wav)|sources\/mods\/JukeboxMusic\/[\w-]+\.ogg)$/i;
const ENCODER_PATHS = ENCODER_FILES.map((file) => "/encoder/" + file);
const DECODER_PATHS = DECODER_FILES.map((file) => "/decoder/" + file);

// Returns {status} to reject, {kind: "decoder", name} for the audio decoder (which the handler
// makes from the installed one), {kind: "renderer", name} for one of the renderer's files
// (desktop/renderer-files.ts, which the handler builds), or {kind, base, name} for the handler
// to contain and serve.
// Throws URIError for malformed percent-encoding (the handler answers 404).
export function resolveServerRequest({ host, method = "", url = "" }: { host?: string; method?: string; url?: string }, { root, catalog }: { root: string; catalog: string }) {
  if (!LOCAL_HOST.test(host ?? "")) return { status: 403 };
  if (!["GET", "HEAD"].includes(method)) return { status: 405 };
  const pathname = decodeURIComponent(new URL(url, "http://localhost").pathname);
  if (ENCODER_PATHS.includes(pathname))
    return { kind: "encoder" as const, base: path.join(root, ENCODER_DIR), name: path.basename(pathname) };
  if (DECODER_PATHS.includes(pathname)) return { kind: "decoder" as const, name: path.basename(pathname) };
  if (pathname.startsWith("/data/")) {
    const name = pathname.slice(6);
    if (!DATA_FILE.test(name)) return { status: 404 };
    return { kind: "data" as const, base: catalog, name };
  }
  const name = pathname.slice(1) || "index.html";
  if (!RENDERER_FILES.includes(name)) return { status: 404 };
  return { kind: "renderer" as const, name };
}
