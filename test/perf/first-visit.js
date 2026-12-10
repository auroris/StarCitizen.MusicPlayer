// Times a first visit to a built web player: an archive picked for the first
// time, with no index saved or published for it, so the page builds its own.
//
//   npm run build
//   node test/perf/first-visit.js <Data.p4k>              serves dist/web; open the address it prints
//   node test/perf/first-visit.js <Data.p4k> --firefox    runs headless Firefox on it three times
//
//   --site <folder>     the built site (default dist/web). Another checkout's, to compare with it.
//   --port <number>     default 4180. A site served beside another wants a port of its own: its
//                       saved indexes go by the address.
//   --label <text>      printed with each result, to tell the builds apart
//   --firefox           start Firefox for each run, and stop when they are done
//   --browser <path>    where Firefox is, if not where it is usually installed
//   --runs <count>      how many runs with --firefox (default 3)
//   --keep              leave the saved indexes as they are, to time a visit that finds one
//   --pick              wait for the archive to be picked on the player's own file input, by
//                       hand or with Playwright's setInputFiles, instead of fetching it; the
//                       time runs from the pick. Always so for an archive over 4 GB.
//
// The address it prints empties the site's saved indexes and then opens the
// player, which picks the archive by itself (the page fetches it, and hands
// it to the file input as a file someone chose) and posts back how long it
// took from there until the player had its catalog, with the stages the page
// logs under ?profile (docs/developing.md, "Profiling the index") and a hash
// of the catalog. Two builds that print the same hash made the same catalog.
// A build from before the stages were logged prints the total alone.
//
// What to know when reading the numbers:
//
//   - Run each build several times, by turns. The same build's runs differ
//     by a fifth and more on a machine that is doing anything else.
//   - The archive is fetched into the browser first, which is not timed. A
//     browser has room for one or two archives of a gigabyte so held, and a
//     page that was left still holds its own for a while: in a browser that
//     stays open, give each run a new tab and close the one before. A run
//     that finds no room says so.
//   - A fetched file is not one picked from disk: the browser reads it from
//     its own store. Times for reads are near enough; they are not a disk's.
//   - With --firefox each run is a Firefox of its own on an empty profile in
//     the temporary folder, removed afterwards. It is found by that profile
//     and is the only process ever stopped; a Firefox already open is not
//     touched. Tried on Windows.
import { spawn, execFileSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    site: { type: "string", default: "dist/web" },
    port: { type: "string", default: "4180" },
    label: { type: "string", default: "" },
    firefox: { type: "boolean" },
    browser: { type: "string" },
    runs: { type: "string", default: "3" },
    pick: { type: "boolean" },
    keep: { type: "boolean" },
  },
});
const archive = positionals[0] && path.resolve(positionals[0]),
  site = path.resolve(values.site);
if (positionals.length !== 1 || !existsSync(archive) || !statSync(archive).isFile()) {
  console.error("usage: node test/perf/first-visit.js <Data.p4k> [--site <folder>] [--port <number>] [--label <text>] [--firefox]");
  process.exit(2);
}
// An archive too large to fetch into the browser (the game's is over 100 GB)
// is picked from disk on the player's own file input instead.
const pick = values.pick || statSync(archive).size > 4 * 2 ** 30;
if (pick && values.firefox) {
  console.error("--firefox fetches the archive, which cannot be done for one picked from disk: drive the browser by hand or with Playwright.");
  process.exit(2);
}
if (!existsSync(path.join(site, "index.html"))) {
  console.error(site + " holds no built site: run npm run build, or name one with --site.");
  process.exit(2);
}

// ── What runs in the page ────────────────────────────────────────────────
// The saved indexes are removed from a page of the site that has none open.
const START = `<!doctype html><meta charset="utf-8"><title>First visit</title><script type="module">
for (const { name } of await indexedDB.databases())
  await new Promise((done) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = request.onerror = request.onblocked = done;
  });
location.replace("/?profile&drive");
</script>`;
const DRIVER = `
const post = (data) => fetch("/__result", { method: "POST", body: JSON.stringify(data) });
try {
  const log = console.log;
  let profile;
  console.log = (...said) => {
    if (String(said[0]).startsWith("Archive profile: ")) profile = JSON.parse(String(said[0]).slice(17));
    log(...said);
  };
  const until = (test, limit, every = 10) => new Promise((resolve, reject) => {
    const from = performance.now();
    const look = () => {
      const got = test();
      if (got) resolve(got);
      else if (performance.now() - from > limit) reject(Error(document.querySelector("header [role=status]")?.textContent || "The page did not get there"));
      else setTimeout(look, every);
    };
    look();
  });
  const input = await until(() => document.querySelector("input[type=file]"), 30000);
  let from;
  if (PICK) {
    // Picked from disk, by hand or by Playwright's setInputFiles: timed from the pick.
    from = await new Promise((resolve) => input.addEventListener("change", (event) => resolve(event.timeStamp), { once: true, capture: true }));
  } else {
  const file = await fetch("/__archive").then((answer) => answer.blob()).then((blob) => new File([blob], "Data.p4k"), (error) => {
    throw Error("The archive could not be fetched into the browser (" + error.message + "). It has room for about two: close the tabs of earlier runs.");
  });
  await until(() => typeof input.onchange === "function", 30000);
  const picked = new DataTransfer();
  picked.items.add(file);
  input.files = picked.files;
  from = performance.now();
  input.dispatchEvent(new Event("change"));
  }
  await until(() => window.browserMusic, 600000, 4);
  const total = performance.now() - from;
  await until(() => profile, 3000, 20).catch(() => {});
  const { events, objects, segments, media, entries, gameSync } = window.browserMusic;
  const text = new TextEncoder().encode(JSON.stringify({ events, objects, segments, media, entries, gameSync }));
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", text))].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const stages = (rows) => (rows ?? []).map(({ stage, ms }) => [stage, Math.round(ms)]);
  await post({ browser: navigator.userAgent.match(/(Firefox|Chrome)\\/[\\d.]+/)?.[0] ?? navigator.userAgent, total: Math.round(total),
    hash, recordings: Object.keys(media).length, worker: stages(profile?.worker.stages), helper: profile?.worker.notes?.hash && ["ms", "read", "digest"].map((k) => Math.round(profile.worker.notes.hash[k])), page: stages(profile?.page.stages), source: profile?.source });
} catch (error) {
  await post({ error: String(error?.message ?? error) });
}
`;

// ── The site, with the archive and the driver beside it ──────────────────
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png",
  ".gz": "application/gzip", ".webmanifest": "application/manifest+json",
};
let heard = () => {};
const results = [];
function print(result) {
  results.push(result);
  const said = result.error
    ? "failed: " + result.error
    : [
        "total " + String(result.total).padStart(5) + " ms",
        result.worker.map(([stage, ms]) => stage + " " + ms).join("  ") || "(this build logs no stages)",
        ...(result.helper ? [`helper: hash ${result.helper[0]} (read ${result.helper[1]}, digest ${result.helper[2]})`] : []),
        "catalog " + result.hash + " (" + result.recordings + " recordings" + (result.source && result.source !== "built" ? ", index " + result.source : "") + ")",
      ].join("   ");
  console.log([values.label, result.browser, said].filter(Boolean).join("   "));
  heard(result);
}
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const send = (type, body) => response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
  if (request.method === "POST" && url.pathname === "/__result") {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      response.writeHead(204).end();
      try {
        print(JSON.parse(body));
      } catch {
        print({ error: "The page posted something that is no result" });
      }
    });
    return;
  }
  if (url.pathname === "/__first-visit") return send(TYPES[".html"], values.keep ? START.replace(/for \(const[\s\S]*?\}\);\s*/, "") : START);
  if (url.pathname === "/__driver.js") return send(TYPES[".js"], "const PICK = " + pick + ";" + DRIVER);
  if (url.pathname === "/__archive") {
    response.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": statSync(archive).size, "Cache-Control": "no-store" });
    return createReadStream(archive).pipe(response);
  }
  let file = path.join(site, decodeURIComponent(url.pathname));
  if (file !== site && !file.startsWith(site + path.sep)) return response.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!existsSync(file)) return response.writeHead(404).end("not found");
  const type = TYPES[path.extname(file)] ?? "application/octet-stream";
  if (!url.searchParams.has("drive") || path.basename(file) !== "index.html") {
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    return createReadStream(file).pipe(response);
  }
  // The player's own page, with the driver after it.
  fs.readFile(file, "utf8").then(
    (html) => send(type, html.replace("</body>", '<script type="module" src="/__driver.js"></script></body>')),
    () => response.writeHead(500).end(),
  );
});
const address = `http://127.0.0.1:${Number(values.port)}/__first-visit`;
try {
  await new Promise((resolve, reject) => server.once("error", reject).listen(Number(values.port), "127.0.0.1", resolve));
} catch (error) {
  console.error(`Port ${values.port} cannot be served on (${error.code ?? error.message}); name another with --port.`);
  process.exit(1);
}

// ── Firefox, one of its own for each run ─────────────────────────────────
const PREFS = [
  ["browser.shell.checkDefaultBrowser", false], ["browser.aboutwelcome.enabled", false], ["browser.tabs.warnOnClose", false],
  ["browser.startup.homepage_override.mstone", "ignore"], ["startup.homepage_welcome_url", ""],
  ["startup.homepage_welcome_url.additional", ""], ["datareporting.policy.dataSubmissionEnabled", false],
  ["datareporting.healthreport.uploadEnabled", false], ["toolkit.telemetry.enabled", false], ["toolkit.telemetry.unified", false],
  ["toolkit.telemetry.reportingpolicy.firstRun", false], ["app.update.auto", false], ["app.normandy.enabled", false],
  ["extensions.update.enabled", false], ["browser.safebrowsing.malware.enabled", false],
  ["browser.safebrowsing.phishing.enabled", false], ["browser.safebrowsing.downloads.enabled", false],
  ["network.captive-portal-service.enabled", false], ["network.connectivity-service.enabled", false],
].map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`).join("\n");

function firefox() {
  if (values.browser) return values.browser;
  if (process.platform === "win32") return path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Mozilla Firefox", "firefox.exe");
  return process.platform === "darwin" ? "/Applications/Firefox.app/Contents/MacOS/firefox" : "firefox";
}
// Every Firefox running on this run's profile, found as test/smoke/desktop.js
// finds the app it started: the one that was started here and whatever it
// started in turn, never another. (The profile's name is in the asking
// command's own line too, so only processes that are Firefox count.)
function running(profile) {
  try {
    if (process.platform === "win32") {
      const ps = `Get-CimInstance Win32_Process -Filter "Name = 'firefox.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${profile.replace(/'/g, "''")}') } | ForEach-Object { $_.ProcessId }`;
      return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true })
        .split(/\s+/).filter(Boolean).map(Number).filter((pid) => pid !== process.pid);
    }
    return execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
      .split("\n")
      .filter((line) => line.includes(profile) && /firefox/i.test(line))
      .map((line) => Number(line.trim().split(/\s+/)[0]))
      .filter((pid) => pid !== process.pid);
  } catch {
    return [];
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function firefoxRun() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "sc-music-first-visit-"));
  await fs.writeFile(path.join(profile, "user.js"), PREFS);
  const child = spawn(firefox(), ["-headless", "-no-remote", "-profile", profile, address], { stdio: "ignore" });
  let tooLong;
  try {
    await Promise.race([
      new Promise((resolve) => (heard = resolve)),
      new Promise((_, reject) => child.once("error", (error) => reject(Error("Firefox did not start (" + error.message + "); name it with --browser")))),
      new Promise((_, reject) => (tooLong = setTimeout(() => reject(Error("No result within fifteen minutes")), 900000))),
    ]);
  } finally {
    clearTimeout(tooLong);
    heard = () => {};
    child.kill();
    for (let tries = 0; tries < 10; tries++) {
      const left = running(profile);
      if (!left.length) break;
      for (const pid of left) try { process.kill(pid); } catch {}
      await wait(500);
    }
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => console.error("Left behind: " + profile));
  }
}

if (values.firefox) {
  try {
    for (let run = 0; run < Number(values.runs); run++) await firefoxRun();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  server.close();
  server.closeAllConnections();
  if (results.some((result) => result.error)) process.exitCode = 1;
} else {
  console.log(`Serving ${site}. Open ${address} for each run${pick ? ", then pick " + archive : ""}; Ctrl+C when done.`);
}
