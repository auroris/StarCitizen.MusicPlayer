// The web player's host (browser/start.ts): there is music once a Star
// Citizen Data.p4k is picked, read here in a worker (browser/), or a saved
// or published index is opened. Picking is CatalogGate's to show; how it
// goes is said in the status line and on the index card (the catalog
// store). Song pages (/song/…) are followed, and the encoder's WebAssembly
// is served compressed.
import { signal } from "@preact/signals-core";
import { browserVersions } from "../../browser/versions.ts";
import { webHost } from "../../browser/web-hosts.ts";
import { archiveIndex } from "../../browser/archive-index.ts";
import { CHECK_DELAY, checkDue, checkMusic, distrustedIds } from "../../browser/music-check.ts";
import { publishedList, publishedSnapshot } from "../../browser/published.ts";
import { archiveTag, identityKey } from "../catalog/index-snapshot.ts";
import { versionStore } from "../catalog/version-store.ts";
import { setLocalRecordingReader, setPieceReader } from "../audio/recording-source.ts";
import { profiler, profileRows } from "../../extractor/profile.ts";
import type { Catalog, ArchiveIdentity, Snapshot } from "../../types/catalog.d.ts";
import type { Host, LoadedCatalog, PlayerCatalog } from "../../types/hosts.d.ts";
import type { InstallRow, VersionStore } from "../catalog/version-store.ts";
import type { ArchiveClient } from "../../browser/archive-client.ts";
import type { ArchiveFileHandle } from "../../browser/web-hosts.ts";
import type { AppState } from "../state/app-state.ts";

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
const LABELS: Record<string, string> = { scan: "Finding music references", dump: "Reading soundbanks",
  catalog: "Linking music cues", desktop_media: "Indexing recordings" };

export function createWebHost(): Host {
  const profiling = profileAsked();
  // How this browser has the archive and hashes it (web-hosts.ts).
  const host = webHost();
  const reopenName = signal<string | null>(null), busy = signal(false);
  let state: AppState, chooser: (() => void) | null = null, handed: PlayerCatalog | undefined;
  let resolveCatalog!: (catalog: LoadedCatalog) => void;
  const catalogReady = new Promise<LoadedCatalog>((resolve) => (resolveCatalog = resolve));
  let db: VersionStore | undefined, cachedId: string | undefined, kept: ArchiveFileHandle | undefined, installRow: InstallRow | undefined;
  let versions: ReturnType<typeof browserVersions> | undefined;
  const say = (text: string) => state.status.say(text);

  async function begin() {
    try {
      db = await versionStore();
      installRow = (await db.installs()).find(row => row.folder === "browser");
      ({ id: cachedId, handle: kept } = installRow ?? {});
    } catch {
      say("Browser storage unavailable. You can still open an archive.");
    }
    versions = db && browserVersions(db, {
      shell: state.shell,
      addInstall() {
        if (handed) location.reload();
        else if (chooser) pick(chooser);
      },
      async openVersion(id) {
        if (handed) {
          const url = new URL(location.href);
          url.searchParams.set("version", id);
          location.assign(url);
        } else await openSaved(id);
      },
    });
    // Consume a deliberate version switch once. Refreshing returns to the file picker.
    const url = new URL(location.href);
    const requested = url.searchParams.get("version");
    if (requested && db) {
      url.searchParams.delete("version");
      history.replaceState(null, "", url);
      try { await openSaved(requested); }
      catch (error) { say(error instanceof Error ? error.message : String(error)); }
    } else if (kept) await reopenKept();
  }

  async function openSaved(id: string) {
    const saved = await db?.get(id);
    if (!saved) throw Error("Saved snapshot is unavailable.");
    await launch(saved.catalog, saved.archive, false, saved.channel);
  }

  // The app's catalog: once a page, like the module the app was.
  async function launch(catalog: Catalog, identity: ArchiveIdentity, available: boolean, channel = "Data.p4k") {
    reopenName.value = null;
    state.catalog.picked();
    await versions?.activate(identityKey(identity), available);
    if (handed) return;
    handed = { ...catalog, channel: catalog.build ? channel : channel + " · " + archiveTag(identity),
      audioAvailable: available, setupComparison: versions?.setupComparison };
    // For the performance scripts (test/perf), which read what was opened.
    window.browserMusic = handed;
    const { events, media, objects: nodes, segments: segmentList, gameSync, build, setupComparison, audioAvailable } = handed;
    resolveCatalog({ events, media, nodes, segmentList, gameSync, channel: handed.channel, build, setupComparison, audioAvailable });
  }

  async function checkLater({ file, data, id, source }: { file: File; data: Snapshot; id: string; source: string }) {
    if (!db) return;
    try {
      const saved = await db?.get(id);
      const { result, ms, row } = await checkMusic({
        fingerprint: host.fingerprint, file, data: saved ?? data, id, source, db, row: installRow,
      });
      installRow = row;
      [cachedId, kept] = [row.id, row.handle];
      if (profiling) console.log("Archive check: " + JSON.stringify({ result, ms, check: row.check }));
      if (result === "miss")
        say("This Data.p4k is not the archive its index was made from. Open it again to index it anew.");
    } catch (error) {
      // Checked another time: the index stays as it is.
      if (profiling) console.warn("Archive check failed", error);
    }
  }

  // The page's stages beside the worker's, as a table and as one line to copy.
  async function printProfile(client: ArchiveClient, timing: ReturnType<typeof profiler>, source: string) {
    try {
      const page = timing.report(),
        worker = await client.call("profile");
      console.table([...profileRows(page, "page"), ...profileRows(worker, "worker")]);
      console.log("Archive profile: " + JSON.stringify({ source, page, worker }));
    } catch (error) {
      console.warn("No archive profile", error);
    }
  }

  // The archive being opened, which a later one called off: an archive reopened
  // by itself leaves the picker usable, and one picked meanwhile goes instead.
  let underway: { close(): void } | undefined;
  async function openArchive(file: File, { reopened = false } = {}) {
    underway?.close();
    let client: ArchiveClient | undefined, gone = false;
    const mine = (underway = { close: () => ((gone = true), client?.close()) });
    state.shell.busy.value = true;
    busy.value = !reopened;
    say("");
    const { index } = state.catalog;
    index.begin("Opening " + file.name, "Reading archive directory…");
    const timing = profiler();
    try {
      client = host.connect((progress) => index.step(progress, LABELS[progress.step]));
      const { data, source, save } = await findIndex(client, file, timing);
      if (gone) return;
      // Past here it is the player's, and nothing calls it off.
      underway = undefined;
      timing.stage("start player");
      await startPlayer(client, data);
      // Saved for the next visit once the player has started: this visit does
      // not need it.
      timing.stage("save index");
      const id = await saveIndex(file, data, save, source);
      timing.stage();
      if (profiling) await printProfile(client, timing, source);
      // A few seconds on, the music where the index says it is checks it (music-check.ts).
      if (db && checkDue(installRow, id, file))
        setTimeout(() => checkLater({ file, data, id, source }), CHECK_DELAY);
    } catch (error) {
      client?.close();
      if (!gone) say(error instanceof Error ? error.message : String(error));
    } finally {
      if (underway === mine) underway = undefined;
      // A later archive's opening has the card and the buttons now.
      if (!gone) {
        index.end();
        state.shell.busy.value = busy.value = false;
      }
    }
  }

  // The index `file` opens with (archive-index.ts): { data, source, save }.
  async function findIndex(client: ArchiveClient, file: File, timing: ReturnType<typeof profiler>) {
    // Asked for now, to be here by the time the archive says which one it is.
    const listed = publishedList({ signal: AbortSignal.timeout(LIST_WAIT) });
    listed.catch(() => {});
    timing.stage("open archive");
    const archive = await client.call("open", file);
    timing.stage("find index");
    return archiveIndex({
      archive, client, db, cachedId, distrusted: distrustedIds(),
      published: () => listed,
      download: (row) => publishedSnapshot(row, { signal: AbortSignal.timeout(SNAPSHOT_WAIT) }),
      onStage(name, row) {
        timing.stage(name === "published" ? "download index" : "build index");
        if (row) state.catalog.index.stage("Loading the published index for " + row.label + "…");
      },
    });
  }

  // The player, on the catalog `data` holds, its recordings read by `client`.
  async function startPlayer(client: ArchiveClient, data: Snapshot) {
    setLocalRecordingReader(path => client.call("read", path));
    // One worker reads the archive: a second request would only queue behind
    // the first, where it could no longer be called off.
    setPieceReader(async (path, from, frames) => {
      const { wav, piece } = await client.call("piece", { path, from, frames });
      return { bytes: wav, piece };
    }, 1);
    await launch(data.catalog, data.archive, true, data.channel);
  }

  // The index kept for the next visit where it is not yet (`save`), and the
  // install row with the handle to reopen `file` with, where this browser gives
  // one, beside which index is its own. The version list, made at launch, then
  // lists it. Answers with the index's id.
  async function saveIndex(file: File, data: Snapshot, save: boolean, source: string) {
    const id = identityKey(data.archive);
    const handle = host.handle(file);
    // What the row knew of this index's check stays with it.
    const same = installRow?.id === id ? installRow : {};
    const install = { ...same, ...(source === "published" && { published: true }), folder: "browser", id, ...(handle ? { handle } : { handle: undefined }) };
    if (!handle) delete install.handle;
    if (db && (save || handle !== kept)) {
      try {
        if (save) await db.save(data, install);
        else await db.install(install);
        installRow = install;
        [cachedId, kept] = [id, handle];
        if (save) await versions?.activate(id, true);
      } catch { say("Index could not be saved for the next visit."); }
    }
    return id;
  }

  // The archive opened last time, from the handle kept for it: at once if this
  // browser still allows reading it, else with one click, which may ask. A
  // handle that no longer opens anything is let go, and the picker is the way.
  async function reopenKept() {
    const file = await host.reopen(kept);
    if (file) return openArchive(file, { reopened: true });
    reopenName.value = kept?.name || "Data.p4k";
  }
  async function reopen() {
    reopenName.value = null;
    const file = await host.reopen(kept, true);
    if (file) return openArchive(file);
    // Gone, or not allowed: the button beside it picks it anew.
    kept = undefined;
    try {
      const row = (await db?.installs())?.find(row => row.folder === "browser");
      if (db && row?.handle) await db.install({ folder: row.folder, id: row.id, ...(row.previous && { previous: row.previous }) });
    } catch {
      // Kept, then: the next visit offers it again and lets it go then.
    }
  }

  function pick(choose: () => void) {
    if (!host.pick) return choose();
    host.pick().then((file) => file && openArchive(file), () => choose());
  }

  return {
    kind: "web",
    loadCatalog(appState) {
      state = appState;
      state.catalog.needArchive();
      begin().catch((error) => say(error instanceof Error ? error.message : String(error)));
      return catalogReady;
    },
    pickArchive: {
      pick,
      open: (file) => void openArchive(file),
      setChooser: (choose) => void (chooser = choose),
      reopenName,
      reopen: () => void reopen(),
      busy,
    },
    versions: { manage: true },
    songRoutes: async () => (await import("/song-routes.js")).default,
    compressedEncoder: true,
  };
}
