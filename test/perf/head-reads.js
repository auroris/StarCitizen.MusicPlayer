// A trial for docs/loader-design.md ("Measured and not built"): how fast a picked file answers many
// small reads spread over it, made in different ways. The reads are the
// recording heads an index makes: one window of `--size` bytes (default
// 66 KB, a local header's room and RECORDING_HEAD) at each recording of a
// catalog the CLI wrote (`--index-only`) for the same archive.
//
//   node test/perf/head-reads.js <Data.p4k> <catalog.json> [--port 4191] [--rounds 3] [--size 67584]
//
// Open the address it prints and pick the archive (or use Playwright's
// setInputFiles on #picker). By turns, each round:
//
//   sync            FileReaderSync, one after another, in one worker
//   async N         file.slice().arrayBuffer(), N at once, in one worker
//   workers N       N reader workers, each FileReaderSync on its share,
//                   handing the bytes back (transferred)
//   workers N ×8    the same, each reader with 8 arrayBuffer() reads at once
//
// Each prints its time for all the reads, with the bytes moved. With a list of
// sizes (--size 4096,16384,67584), only the 8-at-once reads, at each size.
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: "string", default: "4191" }, rounds: { type: "string", default: "3" }, size: { type: "string", default: "67584" } },
});
const [archive, catalogFile] = positionals.map((p) => path.resolve(p));
if (positionals.length !== 2 || !existsSync(archive) || !existsSync(catalogFile)) {
  console.error("usage: node test/perf/head-reads.js <Data.p4k> <catalog.json> [--port 4191] [--rounds 3] [--size 67584]");
  process.exit(2);
}
const archiveSize = statSync(archive).size,
  sizes = values.size.split(",").map(Number),
  size = sizes[0];
const catalog = JSON.parse(readFileSync(catalogFile, "utf8"));
// Where each recording's head lies, in the order the index asks for them.
const spans = Object.values(catalog.entries)
  .filter((entry) => entry && Number.isSafeInteger(entry.offset))
  .map((entry) => {
    const start = Math.max(0, entry.offset - 1024);
    return [start, Math.min(archiveSize, start + size)];
  });

const WORKER = `
const reader = new FileReaderSync();
self.onmessage = async ({ data }) => {
  if (data.reader) {
    // A reader: reads its share and hands each buffer back.
    const { file, spans, inFlight } = data.reader;
    const out = [];
    if (!inFlight) for (const [s, e] of spans) out.push(reader.readAsArrayBuffer(file.slice(s, e)));
    else {
      let next = 0;
      await Promise.all(Array.from({ length: inFlight }, async () => {
        while (next < spans.length) { const i = next++; out[i] = await file.slice(spans[i][0], spans[i][1]).arrayBuffer(); }
      }));
    }
    return postMessage(out, out);
  }
  const { file, spans, rounds, sizes } = data;
  const readers = Array.from({ length: 8 }, () => new Worker(location.href));
  const ways = {
    sync: async () => { let n = 0; for (const [s, e] of spans) n += reader.readAsArrayBuffer(file.slice(s, e)).byteLength; return n; },
  };
  for (const k of [1, 8, 32]) ways["async " + k] = async () => {
    let next = 0, n = 0;
    await Promise.all(Array.from({ length: k }, async () => {
      while (next < spans.length) { const [s, e] = spans[next++]; n += (await file.slice(s, e).arrayBuffer()).byteLength; }
    }));
    return n;
  };
  const byWorkers = (k, inFlight) => async () => {
    // Shares by turns, so each covers the whole file as the index's order does.
    const shares = Array.from({ length: k }, (_, w) => spans.filter((_, i) => i % k === w));
    const got = await Promise.all(shares.map((share, w) => new Promise((resolve) => {
      readers[w].onmessage = ({ data }) => resolve(data.reduce((n, b) => n + b.byteLength, 0));
      readers[w].postMessage({ reader: { file, spans: share, inFlight } });
    })));
    return got.reduce((a, b) => a + b, 0);
  };
  for (const k of [2, 4, 8]) ways["workers " + k] = byWorkers(k, 0);
  for (const k of [2, 4]) ways["workers " + k + " x8"] = byWorkers(k, 8);
  // With several sizes: 8 at once, for each size, and nothing else.
  if (sizes.length > 1) {
    for (const key of Object.keys(ways)) delete ways[key];
    for (const size of sizes) ways["async 8, " + size] = async () => {
      let next = 0, n = 0;
      await Promise.all(Array.from({ length: 8 }, async () => {
        while (next < spans.length) { const [s] = spans[next++]; n += (await file.slice(s, s + size).arrayBuffer()).byteLength; }
      }));
      return n;
    };
  }
  const pause = () => new Promise((r) => setTimeout(r, 0));
  for (let round = 0; round < rounds; round++) {
    const row = {};
    for (const [name, way] of Object.entries(ways)) {
      await pause();
      const from = performance.now();
      const bytes = await way();
      row[name] = Math.round(performance.now() - from);
      row.bytes = bytes;
    }
    postMessage({ round: row });
  }
  postMessage({ done: { reads: spans.length } });
};`;
const PAGE = `<!doctype html><meta charset="utf-8"><title>Head reads</title><p>Pick the archive: <input type=file id=picker></p><pre id=out></pre><script type="module">
const post = (data) => fetch("/__result", { method: "POST", body: JSON.stringify(data) });
const spans = await fetch("/__spans").then((r) => r.json());
picker.addEventListener("change", () => {
  const worker = new Worker("/__worker.js");
  worker.onmessage = ({ data }) => post({ ...data, browser: navigator.userAgent.match(/(Firefox|Chrome)\\/[\\d.]+/)?.[0] });
  worker.onerror = (e) => post({ error: e.message });
  worker.postMessage({ file: picker.files[0], spans, rounds: ${Number(values.rounds)}, sizes: ${JSON.stringify(sizes)} });
}, { once: true });
</script>`;
const rows = [];
http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (request.method === "POST" && url.pathname === "/__result") {
    let body = "";
    request.on("data", (c) => (body += c)).on("end", () => {
      response.end();
      const said = JSON.parse(body);
      if (said.error) console.log(said.browser ?? "", "failed:", said.error);
      if (said.round) {
        rows.push(said.round);
        console.log(said.browser, Object.entries(said.round).map(([k, v]) => `${k} ${v}`).join("   "));
      }
      if (said.done) {
        console.log(said.browser, `${said.done.reads} reads of ${sizes.join(", ")} bytes`);
        for (const key of Object.keys(rows[0] ?? {}).filter((k) => k !== "bytes")) {
          const list = rows.map((row) => row[key]).sort((a, b) => a - b);
          console.log(`  ${key.padEnd(14)} ${list[0]}–${list.at(-1)} ms`);
        }
        rows.length = 0;
      }
    });
    return;
  }
  if (url.pathname === "/__worker.js") return response.writeHead(200, { "content-type": "text/javascript" }).end(WORKER);
  if (url.pathname === "/__spans") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(spans));
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
}).listen(Number(values.port), "127.0.0.1", () =>
  console.log(`${spans.length} reads. Open http://127.0.0.1:${values.port}/ and pick ${archive}; Ctrl+C when done.`));
