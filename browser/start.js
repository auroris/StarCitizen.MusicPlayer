import { identityKey } from "./index-snapshot.js";
import { versionStore } from "./version-store.js";
import { indexProgress } from "./index-progress.js";
import { setLocalRecordingReader } from "./recording-source.js";

const button = document.querySelector("#manage-versions");
const detail = document.querySelector("#detail");
const status = document.querySelector("#status");
const input = document.createElement("input");
input.type = "file";
input.accept = ".p4k";
input.hidden = true;
detail.append(input);
button.hidden = false;
button.textContent = "Open Data.p4k";
button.onclick = () => input.click();
const prompt = document.createElement("p");
prompt.textContent = "Open your installation’s Data.p4k to play its music. The file stays on your device.";
detail.append(prompt);
const browse = document.createElement("button");
browse.hidden = true;
browse.textContent = "Browse saved index";
detail.append(browse);

let db, cachedId;
try {
  db = await versionStore();
  cachedId = (await db.installs()).find(row => row.folder === "browser")?.id;
  browse.hidden = !cachedId;
} catch {
  status.textContent = "Browser storage unavailable. You can still open an archive.";
}

function launch(catalog, identity, available) {
  button.textContent = "Back to file picker";
  button.onclick = () => location.reload();
  detail.replaceChildren();
  window.browserMusic = { ...catalog, channel: "Data.p4k · " + identity.hash.slice(0, 8), audioAvailable: available };
  return import("./app.js");
}

browse.onclick = async () => {
  try {
    const saved = await db.get(cachedId);
    await launch(saved.catalog, saved.archive, false);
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
  button.disabled = browse.disabled = true;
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
        if (cachedId && cachedId !== id) await db.remove(cachedId);
      } catch { status.textContent = "Index could not be saved for the next visit."; }
    }
    setLocalRecordingReader(path => client.call("read", path));
    await launch(catalog, archive, true);
  } catch (error) {
    client?.close();
    status.textContent = error.message;
  } finally {
    progress.stop();
    card.hidden = true;
    button.disabled = browse.disabled = false;
  }
};
