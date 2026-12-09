// Times what the scan does with the XML files once they are in hand, as
// discovery.js's find() does it and with the kernel, by turns: under Node,
// and in a browser's worker.
//
//   node test/perf/xml-kernel/timing.js <install folder> [--rounds 5]            under Node
//   node test/perf/xml-kernel/timing.js <install folder> --serve [--port 4192]   open the address in a browser
//
// The files are read and unpacked first, untimed. Each way then goes through
// all of them: find()'s way makes a Latin-1 string of each (in the browser,
// with browser/latin1.js as the worker does), tests it, parses the files
// worth it with extractor/xml.js, and goes through the names, triggers and
// files they declare; the kernel's way scans each file's bytes, parses those
// worth it, and goes through the same, with extractor/xml.js for any it is not
// sure of. Both must come to the same names, triggers and files.
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { rounds: { type: "string", default: "5" }, serve: { type: "boolean" }, port: { type: "string", default: "4192" } },
});

import { ways } from "./ways.js";

async function load(install) {
  const { Archive, musicPath } = await import("../../../extractor/archive.js");
  const { isSelectedSource } = await import("../../../extractor/discovery.js");
  const archive = new Archive(install, musicPath);
  const { named = archive.files } = archive.files;
  const files = [...named.keys()].filter(musicPath).filter((f) => {
    const lower = f.toLowerCase();
    return lower.endsWith(".xml") && (isSelectedSource(f) || lower.includes("/gameaudio/"));
  }).map((name) => ({ name, bytes: archive.read(name), selected: isSelectedSource(name) }));
  archive.close();
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const install = positionals[0];
  const files = await load(install);
  if (!values.serve) {
    const { xml } = await import("../../../extractor/xml.js");
    const uses = await import("../../../extractor/game-audio-xml.js");
    const { xmlKernel } = await import("./kernel.js");
    const { WORDS, TAGS } = await import("./words.js");
    const kernel = xmlKernel(readFileSync(path.join(here, "kernel.wasm")), { words: WORDS, tags: TAGS });
    const w = ways({ xml, ...uses, latin1: (b) => b.toString("latin1"), kernel });
    const rows = { script: [], kernel: [] };
    let same = true;
    for (let round = 0; round < Number(values.rounds); round++)
      for (const way of ["script", "kernel"]) {
        const from = performance.now();
        const out = w[way](files);
        rows[way].push(Math.round(performance.now() - from));
        rows[way + "Out"] = JSON.stringify(out);
      }
    same = rows.scriptOut === rows.kernelOut;
    console.log(path.basename(install), "Node", process.version, "script", rows.script.join(" "), "kernel", rows.kernel.join(" "), same ? "same" : "DIFFERENT");
  } else {
    const { build } = await import("esbuild");
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const importRoot = root.replaceAll("\\", "/");
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "xml-timing-"));
    await fs.writeFile(path.join(temporary, "worker.js"), `
import { xml } from "${importRoot}/extractor/xml.js";
import * as uses from "${importRoot}/extractor/game-audio-xml.js";
import { latin1 } from "${importRoot}/browser/latin1.js";
import { xmlKernel } from "${importRoot}/test/perf/xml-kernel/kernel.js";
import { WORDS, TAGS } from "${importRoot}/test/perf/xml-kernel/words.js";
import { ways } from "${importRoot}/test/perf/xml-kernel/ways.js";
self.onmessage = async ({ data: { wasm, blob, index, rounds } }) => {
  const all = Buffer.from(blob);
  const files = index.map(([name, start, end, selected]) => ({ name, bytes: all.subarray(start, end), selected }));
  const kernel = xmlKernel(wasm, { words: WORDS, tags: TAGS });
  const w = ways({ xml, ...uses, latin1, kernel });
  const rows = { script: [], kernel: [] }, outs = {};
  for (let round = 0; round < rounds; round++)
    for (const way of ["script", "kernel"]) {
      await new Promise((r) => setTimeout(r, 0));
      const from = performance.now();
      outs[way] = JSON.stringify(w[way](files));
      rows[way].push(Math.round(performance.now() - from));
    }
  postMessage({ rows, same: outs.script === outs.kernel });
};`);
    const built = await build({
      entryPoints: [path.join(temporary, "worker.js")], bundle: true, write: false, format: "iife",
      inject: [path.join(root, "browser/buffer.js")], alias: { "node:path": "path-browserify" },
      absWorkingDir: root, logLevel: "error",     });
    await fs.rm(temporary, { recursive: true });
    const blob = Buffer.concat(files.map((f) => f.bytes));
    let at = 0;
    const index = files.map((f) => [f.name, at, (at += f.bytes.length), f.selected]);
    const page = `<!doctype html><meta charset=utf-8><pre id=out>Running…</pre><script type=module>
const [wasm, blob, index] = await Promise.all([fetch("/kernel.wasm").then((r) => r.arrayBuffer()), fetch("/blob").then((r) => r.arrayBuffer()), fetch("/index").then((r) => r.json())]);
const worker = new Worker("/worker.js");
worker.onmessage = ({ data }) => fetch("/result", { method: "POST", body: JSON.stringify({ ...data, browser: navigator.userAgent.match(/(Firefox|Chrome)\\/[\\d.]+/)?.[0] }) }).then(() => (out.textContent = "done"));
worker.onerror = (e) => fetch("/result", { method: "POST", body: JSON.stringify({ error: e.message }) });
worker.postMessage({ wasm, blob, index, rounds: ${Number(values.rounds)} }, [blob]);
</script>`;
    http.createServer((req, res) => {
      if (req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c)).on("end", () => {
          res.end();
          const r = JSON.parse(body);
          console.log(r.error ? "failed: " + r.error : `${path.basename(install)} ${r.browser} script ${r.rows.script.join(" ")} kernel ${r.rows.kernel.join(" ")} ${r.same ? "same" : "DIFFERENT"}`);
        });
        return;
      }
      if (req.url === "/kernel.wasm") return res.writeHead(200, { "content-type": "application/wasm" }).end(readFileSync(path.join(here, "kernel.wasm")));
      if (req.url === "/blob") return res.writeHead(200).end(blob);
      if (req.url === "/index") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(index));
      if (req.url === "/worker.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(built.outputFiles[0].text);
      res.writeHead(200, { "content-type": "text/html" }).end(page);
    }).listen(Number(values.port), "127.0.0.1", () => console.log(`Open http://127.0.0.1:${values.port}/`));
  }
}
