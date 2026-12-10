import { byteRange } from "./byte-range.ts";

// Shared response policy for the scmusic:// protocol handler, the audio service and server.ts.
const APP_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
};
const SERVER_TYPES: Record<string, string> = {
  ...APP_TYPES,
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".wem": "application/octet-stream",
};
const APP_CSP =
  "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; media-src 'self' blob:; manifest-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const WORKER_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
const DATA_CSP = "default-src 'none'";
const NOSNIFF = Object.freeze({ "X-Content-Type-Options": "nosniff" });
const ENCODER_DIR = "node_modules/@ffmpeg/core/dist/umd";
const ENCODER_FILES = Object.freeze(["ffmpeg-core.js", "ffmpeg-core.wasm"]);

// The workers that run WebAssembly: the encoder's and the decoder's.
const WASM_WORKERS = ["encode-worker.js", "wem-worker.js"];
const DECODER_FILES = Object.freeze(["vgmstream-runtime.js", "vgmstream-cli.wasm"]);

function cspFor(name: string) {
  return WASM_WORKERS.includes(String(name).toLowerCase().replace(/\.ts$/, ".js")) ? WORKER_CSP : APP_CSP;
}

// Ranges apply to GET only; 416 carries just Content-Range, everything else adds Content-Length.
function rangeResponse(method: string | undefined, rangeHeader: string | null | undefined, size: number) {
  const range = method === "GET" ? byteRange(rangeHeader, size) : null;
  if (range?.status === 416) return { status: 416 as const, headers: { ...range.headers } };
  const start = range ? range.start : 0,
    end = range ? range.end : size - 1;
  return {
    status: range ? 206 as const : 200 as const,
    start,
    end,
    headers: { ...range?.headers, "Content-Length": String(end - start + 1) },
  };
}

export {
  APP_TYPES,
  SERVER_TYPES,
  APP_CSP,
  WORKER_CSP,
  DATA_CSP,
  NOSNIFF,
  ENCODER_DIR,
  ENCODER_FILES,
  DECODER_FILES,
  cspFor,
  rangeResponse,
};
