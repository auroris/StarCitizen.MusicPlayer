// Smoke test of the real desktop app: launches Electron from this checkout on
// a throwaway copy of a profile, drives the page over the Chrome DevTools
// Protocol and checks Music Logic end to end, timing its main-thread work.
//
//   npm run smoke                       run the checks, print a timing table
//   npm run smoke -- --shots <dir>      also save screenshots into <dir>
//   npm run smoke -- --keep             leave the app open at the end (debug)
//
//   SC_MUSIC_SMOKE_PROFILE=<dir>        profile to copy (default: the desktop
//                                       app's own userData folder)
//
// Exit status: 0 passed, 1 a check failed, 77 skipped (no profile, or no
// indexed game version with audio). Needs `npm ci` (Electron, the audio
// decoder), a profile with a Star Citizen install indexed in it, and the
// install itself. The app is muted and is the only process ever closed: it is
// found by its own --user-data-dir. The profile it copies is never opened.
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { musicLogic } from "./music-logic.js";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SKIP = 77;
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Skip extends Error {}

// ── The profile ──────────────────────────────────────────────────────────
// Where Electron puts app.getPath("userData") when the app runs from source:
// the platform's app data folder, named after package.json (productName is
// only set for packaged builds).
function defaultProfile() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const name = pkg.productName ?? pkg.name;
  const home = os.homedir();
  const base =
    process.platform === "win32"
      ? process.env.APPDATA ?? path.join(home, "AppData", "Roaming")
      : process.platform === "darwin"
        ? path.join(home, "Library", "Application Support")
        : process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return path.join(base, name);
}

// Caches and per-run state stay behind: they are large, rebuilt on demand,
// or (locks, the debugging port, window state) belong to the live copy.
const LEAVE = new Set([
  "Cache", "Code Cache", "GPUCache", "GrShaderCache", "ShaderCache", "GPUPersistentCache",
  "DawnGraphiteCache", "DawnWebGPUCache", "Crashpad", "blob_storage", "Session Storage",
  "lockfile", "LOCK", "SingletonLock", "SingletonCookie", "SingletonSocket", "DevToolsActivePort",
]);

async function copyProfile(from, to) {
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    if (LEAVE.has(entry.name) || entry.name.startsWith("window-state.json")) continue;
    const a = path.join(from, entry.name),
      b = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await fs.mkdir(b, { recursive: true });
      await copyProfile(a, b);
    } else if (entry.isFile()) {
      // The running app may hold a file open; a lock or journal can be missed.
      await fs.copyFile(a, b).catch((e) => {
        if (!["EBUSY", "EPERM"].includes(e.code)) throw e;
      });
    }
  }
}

function profileSource() {
  const from = path.resolve(process.env.SC_MUSIC_SMOKE_PROFILE || defaultProfile());
  if (!existsSync(path.join(from, "install.json")))
    throw new Skip("No desktop profile with a Star Citizen install at " + from + " (set SC_MUSIC_SMOKE_PROFILE).");
  return from;
}

async function fillProfile({ from, dir }) {
  if (path.resolve(dir) === from) throw Error("Refusing to run on the profile itself");
  await copyProfile(from, dir);
  // A fixed size, centred, never maximized: comparable screenshots.
  await fs.writeFile(path.join(dir, "window-state.json"), JSON.stringify({ width: 1280, height: 800, maximized: false }));
}

// ── The app ──────────────────────────────────────────────────────────────
function electronBinary() {
  try {
    return createRequire(path.join(ROOT, "package.json"))("electron");
  } catch {
    throw new Skip("Electron is not installed in " + ROOT + " (run npm ci).");
  }
}

// Without it the app would go and download the decoder itself (see
// extractor/decoder.js); a smoke test should not.
function checkDecoder() {
  const wasm = path.join("vgm-wasm-r2168", "vgmstream-cli.wasm");
  if (![path.join(ROOT, ".extract-tools"), path.join(os.tmpdir(), "star-citizen-music-player-tools")].some((d) => existsSync(path.join(d, wasm))))
    throw new Skip("The audio decoder is not installed (run npm ci).");
}

function launch(dir) {
  const child = spawn(
    electronBinary(),
    [
      ROOT,
      "--user-data-dir=" + dir,
      "--remote-debugging-port=0",
      "--mute-audio",
      // Timers and audio keep their pace when the window is covered.
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  const output = [];
  const keep = (b) => output.push(...String(b).split(/\r?\n/).filter(Boolean));
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const exited = new Promise((r) => child.once("exit", r));
  return { child, output, exited };
}

// Chromium writes the port it chose to DevToolsActivePort in its own
// profile, so this can only ever find the instance launched here.
async function devtoolsPort(dir, app) {
  const file = path.join(dir, "DevToolsActivePort");
  for (let i = 0; i < 300; i++) {
    if (app.child.exitCode != null) throw Error("The app exited at start:\n" + app.output.join("\n"));
    const text = await fs.readFile(file, "utf8").catch(() => "");
    const port = Number(text.split(/\r?\n/)[0]);
    if (port > 0) return port;
    await wait(100);
  }
  throw Error("The app opened no debugging port");
}

// Every process still running with this run's --user-data-dir: the app's own
// helpers, never another copy of the app.
function strays(dir) {
  const needle = "--user-data-dir=" + dir;
  try {
    if (process.platform === "win32") {
      const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${needle.replace(/'/g, "''")}') } | ForEach-Object { $_.ProcessId }`;
      return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true })
        .split(/\s+/).filter(Boolean).map(Number);
    }
    return execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
      .split("\n")
      .filter((l) => l.includes(needle))
      .map((l) => Number(l.trim().split(/\s+/)[0]));
  } catch {
    return [];
  }
}

async function shutDown(app, port, dir) {
  // Politely first, so Chromium flushes and releases the profile.
  if (port && app.child.exitCode == null) {
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      const browser = await Cdp.connect(webSocketDebuggerUrl);
      browser.send("Browser.close").catch(() => {});
      await Promise.race([app.exited, wait(5000)]);
      browser.close();
    } catch {}
  }
  if (app.child.exitCode == null) {
    app.child.kill();
    await Promise.race([app.exited, wait(5000)]);
  }
  for (let i = 0; i < 10; i++) {
    const left = strays(dir);
    if (!left.length) break;
    for (const pid of left) try { process.kill(pid); } catch {}
    await wait(500);
  }
}

// ── CDP ──────────────────────────────────────────────────────────────────
class Cdp {
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(Error("Could not connect to " + url));
    });
    return new Cdp(ws);
  }
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id != null) {
        const p = this.pending.get(d.id);
        this.pending.delete(d.id);
        if (!p) return;
        if (d.error) p.reject(Error(d.error.message + (d.error.data ? ": " + d.error.data : "")));
        else p.resolve(d.result);
      } else for (const fn of this.listeners.get(d.method) ?? []) fn(d.params);
    };
    ws.onclose = () => {
      for (const p of this.pending.values()) p.reject(Error("The page connection closed"));
      this.pending.clear();
    };
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() {
    this.ws.close();
  }
}

// The page, driven as a listener would: real mouse and key events where it
// matters, page functions for looking.
class Page {
  constructor(cdp) {
    this.cdp = cdp;
    this.problems = []; // console errors and uncaught exceptions, all run
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error" || p.type === "assert")
        this.problems.push("console." + p.type + ": " + p.args.map((a) => a.value ?? a.description).join(" "));
    });
    cdp.on("Runtime.exceptionThrown", (p) => {
      const d = p.exceptionDetails;
      this.problems.push("uncaught: " + (d.exception?.description ?? d.text));
    });
    cdp.on("Log.entryAdded", ({ entry }) => {
      if (entry.level === "error") this.problems.push("log: " + entry.text + (entry.url ? " (" + entry.url + ")" : ""));
    });
  }
  async init() {
    await this.cdp.send("Runtime.enable");
    await this.cdp.send("Log.enable");
    await this.cdp.send("Page.enable");
    // Keeps the page "focused" so focus-dependent behaviour does not depend
    // on what the user is doing with their own windows meanwhile.
    await this.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  }
  // Runs fn(...args) in the page and returns its (JSON) result.
  async eval(fn, ...args) {
    return this.run(`(${fn})(...${JSON.stringify(args)})`);
  }
  async run(expression) {
    const r = await this.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails)
      throw Error("In page: " + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    return r.result.value;
  }
  async until(fn, { timeout = 10000, every = 100, what = "condition" } = {}, ...args) {
    const end = Date.now() + timeout;
    for (;;) {
      const v = await this.eval(fn, ...args);
      if (v) return v;
      if (Date.now() > end) throw Error("Timed out waiting for " + what);
      await wait(every);
    }
  }
  // Brings the element fn(...args) returns into view and gives its centre,
  // after checking nothing covers it there.
  async target(fn, ...args) {
    // The page's CSP forbids eval, so the finder is spliced in as source.
    const look = (find, args) => {
        const el = find(...args);
        if (!el) return { error: "no such element" };
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height) return { error: "element is not displayed" };
        const x = b.left + b.width / 2,
          y = b.top + b.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit)))
          return { error: "covered by " + (hit ? hit.tagName.toLowerCase() + "." + [...hit.classList].join(".") : "nothing") };
        return { x, y, box: [b.left, b.top, b.width, b.height] };
      };
    const r = await this.run(`(${look})((${fn}), ${JSON.stringify(args)})`);
    if (r.error) throw Error("Cannot reach element: " + r.error + " [" + String(fn).replace(/\s+/g, " ").slice(0, 120) + "]");
    return r;
  }
  async mouse(type, x, y, extra = {}) {
    await this.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });
  }
  async click(fn, ...args) {
    const { x, y } = await this.target(fn, ...args);
    await this.mouse("mouseMoved", x, y, { button: "none" });
    await this.mouse("mousePressed", x, y, { buttons: 1 });
    await this.mouse("mouseReleased", x, y);
  }
  async dblclick(fn, ...args) {
    const { x, y } = await this.target(fn, ...args);
    await this.mouse("mouseMoved", x, y, { button: "none" });
    for (const clickCount of [1, 2]) {
      await this.mouse("mousePressed", x, y, { buttons: 1, clickCount });
      await this.mouse("mouseReleased", x, y, { clickCount });
    }
  }
  // Points at an element (pointerenter/over) without clicking.
  async hover(fn, ...args) {
    const { x, y } = await this.target(fn, ...args);
    await this.mouse("mouseMoved", x, y, { button: "none" });
  }
  // Presses on a range input at fraction `from` of its width and drags to
  // `to` in `steps` moves: one input event each, then a change on release.
  async drag(fn, from, to, steps, ...args) {
    const { box } = await this.target(fn, ...args);
    const [left, top, width, height] = box,
      y = top + height / 2,
      at = (f) => left + 8 + (width - 16) * f;
    await this.mouse("mouseMoved", at(from), y, { button: "none" });
    await this.mouse("mousePressed", at(from), y, { buttons: 1 });
    for (let i = 1; i <= steps; i++) {
      await this.mouse("mouseMoved", at(from + ((to - from) * i) / steps), y, { buttons: 1 });
      await wait(30);
    }
    await this.mouse("mouseReleased", at(to), y);
  }
  async key(key, code = key.length === 1 ? "Key" + key.toUpperCase() : key) {
    const text = key.length === 1 ? key : undefined;
    if (/^\d$/.test(key)) code = "Digit" + key;
    if (key === " ") code = "Space";
    const windowsVirtualKeyCode = key === "Escape" ? 27 : key === " " ? 32 : key.toUpperCase().charCodeAt(0);
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, text, windowsVirtualKeyCode });
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
  }
  async type(text) {
    await this.cdp.send("Input.insertText", { text });
  }
  async screenshot(file) {
    // Two frames, so the picture shows the page as it now stands.
    await this.eval(() => new Promise((r) => {
      requestAnimationFrame(() => requestAnimationFrame(r));
      setTimeout(r, 500);
    }));
    const { data } = await this.cdp.send("Page.captureScreenshot", { format: "png" });
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.from(data, "base64"));
  }
  // Sets <input type=file> to the given files, as a pick in the file dialog would.
  async setFiles(selector, files) {
    const { root } = await this.cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await this.cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) throw Error("No element " + selector);
    await this.cdp.send("DOM.setFileInputFiles", { nodeId, files });
  }
}

// ── Checks ───────────────────────────────────────────────────────────────
class Report {
  constructor() {
    this.passed = 0;
    this.failed = [];
    this.notes = [];
  }
  check(name, ok, detail = "") {
    if (ok) this.passed++;
    else this.failed.push(name);
    console.log((ok ? "  pass  " : "  FAIL  ") + name + (detail ? "  (" + detail + ")" : ""));
    return !!ok;
  }
  note(text) {
    this.notes.push(text);
    console.log("  note  " + text);
  }
  // A step that throws fails as a whole, and the run goes on with the next.
  async step(name, fn) {
    console.log("\n" + name);
    try {
      await fn();
    } catch (e) {
      this.check(name + " ran to the end", false, e.message.split("\n")[0]);
    }
  }
}

async function main() {
  let profile, app, port, cdp;
  const report = new Report();
  const shots = option("--shots") && path.resolve(option("--shots"));
  // Ctrl+C: drop the page, so the run fails fast and still cleans up.
  const interrupt = () => {
    report.failed.push("interrupted");
    cdp?.close();
  };
  if (!flag("--keep")) process.once("SIGINT", interrupt);
  try {
    electronBinary();
    checkDecoder();
    const from = profileSource();
    profile = { from, dir: await fs.mkdtemp(path.join(os.tmpdir(), "scmusic-smoke-")) };
    await fillProfile(profile);
    console.log("Profile copied from " + profile.from + "\n  to " + profile.dir);
    app = launch(profile.dir);
    port = await devtoolsPort(profile.dir, app);
    let target;
    for (let i = 0; i < 100 && !target; i++) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json().catch(() => []);
      target = list.find((t) => t.type === "page" && t.url.startsWith("scmusic://player"));
      if (!target) await wait(100);
    }
    if (!target) throw Error("The player page did not open");
    cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    const page = new Page(cdp);
    await page.init();
    // Load again with the console watched from the very start.
    const loaded = new Promise((r) => cdp.on("Page.loadEventFired", r));
    await cdp.send("Page.reload", { ignoreCache: true });
    await loaded;
    await musicLogic({ page, report, shots, Skip, wait });
    report.check("No console errors or uncaught exceptions during the run", !page.problems.length,
      page.problems.slice(0, 5).join(" | ") + (page.problems.length > 5 ? " | …" : ""));
    if (flag("--keep")) {
      console.log("\nLeaving the app open (--keep); press Ctrl+C to close it.");
      await new Promise((r) => process.once("SIGINT", r));
    }
  } catch (e) {
    if (e instanceof Skip) {
      console.log("\nSKIPPED: " + e.message);
      process.exitCode = SKIP;
    } else {
      console.log("\nFAIL: " + (e.stack ?? e.message));
      report.failed.push("run");
      process.exitCode = 1;
    }
  } finally {
    cdp?.close();
    if (app) await shutDown(app, port, profile.dir);
    if (profile) await fs.rm(profile.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((e) =>
      console.log("Could not remove " + profile.dir + ": " + e.message));
    process.off("SIGINT", interrupt);
    // The main process's own errors; Chromium's internal log lines are noise.
    const mainErrors = (app?.output ?? []).filter((l) => /error|exception/i.test(l) && !/^\[\d+:\d+\/[\d.]+:/.test(l));
    if (mainErrors.length) console.log("\nMain process output:\n  " + mainErrors.slice(0, 10).join("\n  "));
  }
  if (process.exitCode === SKIP) return;
  console.log(`\n${report.passed} passed, ${report.failed.length} failed` + (report.failed.length ? ": " + report.failed.join("; ") : ""));
  if (report.failed.length) process.exitCode = 1;
}

main();
