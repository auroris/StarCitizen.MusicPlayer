// A trial for docs/loader-design.md's first prototype: whether the browser's
// SHA-256 of the directory (crypto.subtle.digest) runs alongside the archive
// worker's own work, or takes the worker's time from it. The loader design's
// largest saving rests on the first.
//
//   node test/perf/digest-overlap.js <Data.p4k> [--port 4190] [--rounds 5] [--pick]
//
// Open the address it prints in the browser to try (or have Playwright do
// it). The page fetches the archive (not timed), or, with --pick or for an
// archive over 4 GB such as the game's, shows a file input to pick it from
// disk with (or for Playwright's setInputFiles). It hands it to a worker, and
// the worker reads its directory with FileReaderSync and then, by turns:
//
//   digest      the digest alone
//   parse       parseCentralDirectory alone, as the index does it
//   together    the digest asked for, then the parse at once, then the
//               digest awaited: the time until both are done
//   sliced      the same, the parse yielding to the event loop every
//               8 MB of records, which tells when the digest finished
//   spin        300 ms of arithmetic alone, and with the digest beside it
//   picked: …   from the file to the directory parsed and hashed: as the
//               worker does it now, with the hash in a second worker sent
//               a copy, and with a second worker reading its own copy
//
// If `together` comes near the larger of `digest` and `parse`, they overlap;
// near their sum, they do not. The results are printed here, one line a
// round, with the least and the most of each.
import { createReadStream, existsSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: "string", default: "4190" }, rounds: { type: "string", default: "5" }, pick: { type: "boolean" } },
});
const PICK_ABOVE = 4 << 30;
const archive = positionals[0] && path.resolve(positionals[0]);
if (positionals.length !== 1 || !existsSync(archive) || !statSync(archive).isFile()) {
  console.error("usage: node test/perf/digest-overlap.js <Data.p4k> [--port 4190] [--rounds 5]");
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// Written into the worker's imports, where a Windows path's backslashes would be escapes.
const importRoot = root.replaceAll("\\", "/");

// The worker, built from the players' own code as browser/build.js builds
// the archive worker: the buffer package in place of Node's.
const WORKER = `
import { locateDirectory } from "${importRoot}/extractor/zip64-directory.cjs";
import { parseCentralDirectory } from "${importRoot}/extractor/central-directory.js";
import { RECORDINGS, musicPath } from "${importRoot}/extractor/archive-entry.js";
const reader = new FileReaderSync();
const read = (file, offset, length) => Buffer.from(reader.readAsArrayBuffer(file.slice(offset, offset + length)));
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
// As a helper: hashes what it is sent, or reads it from the file first.
async function helper({ bytes, file, start, length }) {
  bytes ??= reader.readAsArrayBuffer(file.slice(start, start + length));
  postMessage({ hash: await crypto.subtle.digest("SHA-256", bytes) });
}
let hasher;
const hashElsewhere = (message, transfer) => new Promise((resolve) => {
  hasher.onmessage = ({ data }) => resolve(data.hash);
  hasher.postMessage(message, transfer);
});
self.onmessage = async ({ data }) => {
  if (data.helper) return helper(data.helper);
  const { file, rounds } = data;
  hasher = new Worker(location.href);
  const { start, length } = locateDirectory(file.size, (offset, n) => read(file, offset, n));
  const dir = read(file, start, length);
  const kept = parseCentralDirectory(dir, musicPath, RECORDINGS).size;
  const runs = {
    digest: async () => {
      await crypto.subtle.digest("SHA-256", dir);
    },
    parse: async () => {
      parseCentralDirectory(dir, musicPath, RECORDINGS);
    },
    together: async () => {
      const hashed = crypto.subtle.digest("SHA-256", dir);
      parseCentralDirectory(dir, musicPath, RECORDINGS);
      await hashed;
    },
    "sliced alone": async () => {
      await slices();
    },
    sliced: async (from) => {
      let digested;
      const hashed = crypto.subtle.digest("SHA-256", dir).then(() => (digested = performance.now() - from));
      await slices();
      const parsed = performance.now() - from;
      await hashed;
      return { parsed: Math.round(parsed), digested: Math.round(digested) };
    },
    // From the file picked to the directory both parsed and hashed: as the
    // worker does now (read, hash, parse), and with the hash in a second
    // worker, sent a copy of the directory or reading its own.
    "picked: now": async () => {
      const bytes = read(file, start, length);
      await crypto.subtle.digest("SHA-256", bytes);
      parseCentralDirectory(bytes, musicPath, RECORDINGS);
    },
    "picked: copy to helper": async () => {
      const bytes = read(file, start, length);
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
      const hashed = hashElsewhere({ helper: { bytes: copy } }, [copy]);
      parseCentralDirectory(bytes, musicPath, RECORDINGS);
      await hashed;
    },
    "picked: helper reads": async () => {
      const hashed = hashElsewhere({ helper: { file, start, length } });
      const bytes = read(file, start, length);
      parseCentralDirectory(bytes, musicPath, RECORDINGS);
      await hashed;
    },
    // Work that touches no memory: 300 ms of arithmetic, with the digest
    // asked for first, against the same alone.
    spin: async () => {
      spin(300);
    },
    "spin together": async () => {
      const hashed = crypto.subtle.digest("SHA-256", dir);
      spin(300);
      await hashed;
    },
  };
  function spin(ms) {
    const until = performance.now() + ms;
    let x = 0;
    while (performance.now() < until) for (let i = 0; i < 1000; i++) x = (x * 31 + i) | 0;
    return x;
  }
  async function slices() {
    // The directory parsed a piece at a time: the records of about 8 MB,
    // then a turn of the event loop. Not the index's parse, which runs in
    // one go; the same work in slices.
    let p = 0;
    while (p < dir.length) {
      let end = p;
      while (end < dir.length && end - p < 8 << 20)
        end += 46 + dir.readUInt16LE(end + 28) + dir.readUInt16LE(end + 30) + dir.readUInt16LE(end + 32);
      parseCentralDirectory(dir.subarray(p, end), musicPath, RECORDINGS);
      p = end;
      await pause();
    }
  }
  for (let round = 0; round < rounds; round++) {
    const row = {};
    for (const [name, run] of Object.entries(runs)) {
      await pause();
      const from = performance.now();
      const said = await run(from);
      row[name] = Math.round(performance.now() - from);
      if (said) Object.assign(row, Object.fromEntries(Object.entries(said).map(([k, v]) => [name + " " + k, v])));
    }
    postMessage({ round: row });
  }
  postMessage({ done: { directory: length, kept, cores: navigator.hardwareConcurrency } });
};
`;
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "digest-overlap-"));
await fs.writeFile(path.join(temporary, "worker.js"), WORKER);
const built = await build({
  entryPoints: [path.join(temporary, "worker.js")], bundle: true, write: false, format: "iife",
  inject: [path.join(root, "browser/buffer.js")], alias: { "node:path": "path-browserify" },
  absWorkingDir: root, logLevel: "error",
});
await fs.rm(temporary, { recursive: true });
const workerCode = built.outputFiles[0].text;

// An archive too large to fetch into the browser (the game's is over 100 GB)
// is picked from disk instead, which is also how the player gets it.
const pick = values.pick || statSync(archive).size > PICK_ABOVE;
const PAGE = `<!doctype html><meta charset="utf-8"><title>Digest overlap</title>${pick ? `<p>Pick <code>${archive.replace(/[<&]/g, "")}</code>: <input type=file id=picker></p>` : ""}<pre id=out>${pick ? "Waiting for the archive…" : "Fetching the archive…"}</pre><script type="module">
const post = (data) => fetch("/__result", { method: "POST", body: JSON.stringify(data) });
try {
  const file = ${pick
    ? `await new Promise((resolve) => picker.addEventListener("change", () => resolve(picker.files[0]), { once: true }))`
    : `await fetch("/__archive").then((r) => r.blob())`};
  out.textContent = "Running…";
  const worker = new Worker("/__worker.js");
  worker.onmessage = ({ data }) => post({ ...data, browser: navigator.userAgent.match(/(Firefox|Chrome)\\/[\\d.]+/)?.[0] });
  worker.onerror = (e) => post({ error: e.message });
  worker.postMessage({ file, rounds: ${Number(values.rounds)} });
} catch (error) {
  post({ error: String(error?.message ?? error) });
}
</script>`;

const rows = [];
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (request.method === "POST" && url.pathname === "/__result") {
    let body = "";
    request.on("data", (chunk) => (body += chunk)).on("end", () => {
      response.end();
      const said = JSON.parse(body);
      if (said.error) console.log(said.browser ?? "", "failed:", said.error);
      if (said.round) {
        rows.push(said.round);
        console.log(said.browser, Object.entries(said.round).map(([k, v]) => `${k} ${v}`).join("   "));
      }
      if (said.done) {
        console.log(said.browser, `directory ${(said.done.directory / 1048576).toFixed(0)} MB, ${said.done.kept} kept, ${said.done.cores} cores`);
        for (const key of Object.keys(rows[0] ?? {})) {
          const list = rows.map((row) => row[key]).sort((a, b) => a - b);
          console.log(`  ${key.padEnd(16)} ${list[0]}–${list.at(-1)} ms`);
        }
        rows.length = 0;
        process.emit("measured");
      }
    });
    return;
  }
  if (url.pathname === "/__worker.js") return response.writeHead(200, { "content-type": "text/javascript" }).end(workerCode);
  if (url.pathname === "/__archive") {
    response.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(archive).size });
    return createReadStream(archive).pipe(response);
  }
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
server.listen(Number(values.port), "127.0.0.1", () =>
  console.log(`Open http://127.0.0.1:${values.port}/ in each browser to try; Ctrl+C when done.`));
