import { browserVersions } from "./versions.js";
import { archiveClient } from "./archive-client.js";
import { archiveIndex, indexNeeded } from "./archive-index.js";
import { publishedList, publishedSnapshot } from "./published.js";
import { identityKey } from "../public/index-snapshot.js";
import { versionStore } from "../public/version-store.js";
import { indexProgress } from "../public/index-progress.js";
import { setLocalRecordingReader, setPieceReader } from "../public/recording-source.js";
import { profiler, profileRows } from "../extractor/profile.js";

// How long the published list and one published index may take to arrive
// before the archive is indexed here instead: not much longer than indexing
// takes, or waiting would be the slower way.
const LIST_WAIT = 4000,
  SNAPSHOT_WAIT = 15000;
// Where the time went when an archive was opened is printed to the console
// for a page opened with ?profile, or in a browser where the console was told
// localStorage.setItem("sc-music-profile", "1"), which outlasts reloads.
function profileAsked() {
  if (new URL(location.href).searchParams.has("profile")) return true;
  try {
    return Boolean(localStorage.getItem("sc-music-profile"));
  } catch {
    return false;
  }
}
const profiling = profileAsked();

const manage = document.querySelector("#manage-versions");
const button = document.createElement("button");
button.className = "archive-picker";
const detail = document.querySelector("#detail");
const status = document.querySelector("#status");
const input = document.createElement("input");
input.type = "file";
input.accept = ".p4k";
input.hidden = true;
const repo = document.createElement("a");
repo.className = "archive-link";
repo.href = "https://github.com/auroris/StarCitizen.MusicPlayer";
repo.target = "_blank";
repo.rel = "noopener noreferrer";
repo.textContent = "View on GitHub";
detail.append(input, button, repo);
button.textContent = "Open a Star Citizen Data.p4k";
button.onclick = () => input.click();
let db, cachedId;
try {
  db = await versionStore();
  cachedId = (await db.installs()).find(row => row.folder === "browser")?.id;
} catch {
  status.textContent = "Browser storage unavailable. You can still open an archive.";
}

const versions = db && browserVersions(db, {
  addInstall() {
    document.querySelector("#version-manager").close();
    if (window.browserMusic) location.reload();
    else input.click();
  },
  async openVersion(id) {
    if (window.browserMusic) {
      const url = new URL(location.href);
      url.searchParams.set("version", id);
      location.assign(url);
    } else await openSaved(id);
  },
});

async function openSaved(id) {
  const saved = await db.get(id);
  if (!saved) throw Error("Saved snapshot is unavailable.");
  await launch(saved.catalog, saved.archive, false, saved.channel);
}

async function launch(catalog, identity, available, channel = "Data.p4k") {
  detail.replaceChildren();
  await versions?.activate(identityKey(identity), available);
  window.browserMusic = { ...catalog, channel: catalog.build ? channel : channel + " · " + identity.hash.slice(0, 8),
    audioAvailable: available, setupComparison: versions?.setupComparison };
  return import("../public/app.js");
}

// The archive worker, and beside it the helper that hashes the directory
// (browser/hash-worker.js), the two joined by a channel of their own.
//
// Only in Chromium, whose digest holds the thread that asks for it: there
// the helper hashes while the archive worker parses. Elsewhere the archive
// worker reads the directory once and hashes it itself, parsing meanwhile.
// In Firefox that is the faster way, because its digest leaves the worker
// free, and two workers reading the directory at once take as long as
// reading it twice (docs/loader-design.md, "Measured on the real archive").
// navigator.userAgentData is Chromium's alone.
const HELPER = Boolean(globalThis.navigator?.userAgentData);
function connect(report) {
  const worker = new Worker(new URL("./archive-worker.js", import.meta.url));
  const client = archiveClient(worker, report);
  if (!HELPER) return client;
  const helper = new Worker(new URL("./hash-worker.js", import.meta.url)),
    { port1, port2 } = new MessageChannel();
  helper.postMessage({ port: port2 }, [port2]);
  worker.postMessage({ helper: port1 }, [port1]);
  return { ...client, close: () => (helper.terminate(), client.close()) };
}

// The page's stages beside the worker's, as a table and as one line to copy.
async function printProfile(client, timing, source) {
  try {
    const page = timing.report(),
      worker = await client.call("profile");
    console.table([...profileRows(page, "page"), ...profileRows(worker, "worker")]);
    console.log("Archive profile: " + JSON.stringify({ source, page, worker }));
  } catch (error) {
    console.warn("No archive profile", error);
  }
}

input.onchange = async () => {
  const file = input.files[0];
  if (!file) return;
  input.value = "";
  manage.disabled = button.disabled = true;
  status.textContent = "";
  const card = document.querySelector("#index-card");
  const stage = document.querySelector("#index-stage");
  document.querySelector("#index-heading").textContent = "Opening " + file.name;
  stage.textContent = "Reading archive directory…";
  card.hidden = false;
  const progress = indexProgress(document.querySelector("#index-progress"));
  progress.start();
  const labels = { scan: "Finding music references", dump: "Reading soundbanks",
    catalog: "Linking music cues", desktop_media: "Indexing recordings" };
  const timing = profiler();
  let client;
  try {
    client = connect(({ step, done, total }) => {
      progress.advance(step, done, total);
      stage.textContent = labels[step];
    });
    // Asked for now, to be here by the time the archive says which one it is.
    const listed = publishedList({ signal: AbortSignal.timeout(LIST_WAIT) });
    listed.catch(() => {});
    timing.stage("open archive");
    const opening = client.call("open", file);
    // When no index could be this archive's, the worker is asked for one now,
    // to build while the directory is hashed.
    const needed = indexNeeded(file.size, { db, published: () => listed });
    const indexing = needed.then((yes) => (yes ? client.call("index") : undefined));
    indexing.catch(() => {});
    const archive = await opening;
    timing.stage("find index");
    const { data, source, save } = await archiveIndex({
      archive, client, db, cachedId, indexing: (await needed) ? indexing : undefined,
      published: () => listed,
      download: (row) => publishedSnapshot(row, { signal: AbortSignal.timeout(SNAPSHOT_WAIT) }),
      onStage(name, row) {
        timing.stage(name === "published" ? "download index" : "build index");
        if (row) stage.textContent = "Loading the published index for " + row.label + "…";
      },
    });
    timing.stage("save index");
    const id = identityKey(data.archive);
    if (db && save) {
      try {
        await db.save(data, { folder: "browser", id });
        cachedId = id;
      } catch { status.textContent = "Index could not be saved for the next visit."; }
    }
    setLocalRecordingReader(path => client.call("read", path));
    // One worker reads the archive: a second request would only queue behind
    // the first, where it could no longer be called off.
    setPieceReader(async (path, from, frames) => {
      const { wav, piece } = await client.call("piece", { path, from, frames });
      return { bytes: wav, piece };
    }, 1);
    timing.stage("start player");
    await launch(data.catalog, data.archive, true, data.channel);
    timing.stage();
    if (profiling) await printProfile(client, timing, source);
  } catch (error) {
    client?.close();
    status.textContent = error.message;
  } finally {
    progress.stop();
    card.hidden = true;
    manage.disabled = button.disabled = false;
  }
};

// Consume a deliberate version switch once. Refreshing returns to the file picker.
const url = new URL(location.href);
const requested = url.searchParams.get("version");
if (requested && db) {
  url.searchParams.delete("version");
  history.replaceState(null, "", url);
  try { await openSaved(requested); }
  catch (error) { status.textContent = error.message; }
}
