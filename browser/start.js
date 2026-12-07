import { browserVersions } from "./browser-versions.js";
import { identityKey } from "./index-snapshot.js";
import { versionStore } from "./version-store.js";
import { indexProgress } from "./index-progress.js";
import { setLocalRecordingReader, setPieceReader } from "./recording-source.js";

const manage = document.querySelector("#manage-versions");
const back = document.createElement("button");
back.hidden = true;
manage.after(back);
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
const browse = document.createElement("button");
browse.hidden = true;
browse.textContent = "Browse saved index";
back.after(browse);

let db, cachedId;
try {
  db = await versionStore();
  cachedId = (await db.installs()).find(row => row.folder === "browser")?.id;
  browse.hidden = !cachedId;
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
  browse.hidden = true;
  back.hidden = false;
  back.textContent = "Back to file picker";
  back.onclick = () => location.reload();
  detail.replaceChildren();
  await versions?.activate(identityKey(identity), available);
  window.browserMusic = { ...catalog, channel: catalog.build ? channel : channel + " · " + identity.hash.slice(0, 8),
    audioAvailable: available, setupComparison: versions?.setupComparison };
  return import("./app.js");
}

browse.onclick = async () => {
  try {
    await openSaved(cachedId);
  } catch (error) { status.textContent = error.message; }
};

function connect(report) {
  const worker = new Worker("/archive-worker.js");
  const pending = new Map();
  let sequence = 0, failed;
  worker.onmessage = ({ data }) => {
    if (data.progress) return report(data.progress);
    const request = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) request.reject(Error(data.error));
    else request.resolve(data.result);
  };
  worker.onerror = worker.onmessageerror = () => {
    failed = Error("The archive worker stopped. Reopen the archive to try again.");
    for (const request of pending.values()) request.reject(failed);
    pending.clear();
    worker.terminate();
  };
  return {
    close: () => worker.terminate(),
    call(method, value) {
      if (failed) return Promise.reject(failed);
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, method, value });
      });
    },
  };
}

input.onchange = async () => {
  const file = input.files[0];
  if (!file) return;
  input.value = "";
  manage.disabled = button.disabled = browse.disabled = true;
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
  let client;
  try {
    client = connect(({ step, done, total }) => {
      progress.advance(step, done, total);
      stage.textContent = labels[step];
    });
    const archive = await client.call("open", file);
    const id = identityKey(archive);
    const saved = await db?.get(id);
    let catalog;
    if (saved?.origin === "local") {
      catalog = saved.catalog;
      await client.call("mount", catalog.entries);
    } else {
      catalog = await client.call("index");
    }
    if (db && (saved?.origin !== "local" || id !== cachedId)) {
      try {
        await db.save({ format: "sc-music-index", version: 1, channel: "Data.p4k", archive, catalog },
          { folder: "browser", id });
      } catch { status.textContent = "Index could not be saved for the next visit."; }
    }
    setLocalRecordingReader(path => client.call("read", path));
    // One worker reads the archive: a second request would only queue behind
    // the first, where it could no longer be called off.
    setPieceReader(async (path, from, frames) => {
      const { wav, piece } = await client.call("piece", { path, from, frames });
      return { bytes: wav, piece };
    }, 1);
    await launch(catalog, archive, true);
  } catch (error) {
    client?.close();
    status.textContent = error.message;
  } finally {
    progress.stop();
    card.hidden = true;
    manage.disabled = button.disabled = browse.disabled = false;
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
