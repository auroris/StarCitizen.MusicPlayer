# Versions, build comparisons, and browser mode

Manage Star Citizen builds, compare cue and recording additions across versions, share `.json.gz` index snapshots, run the web player, extract catalogs via CLI, and host a local catalog server.

## Manage versions in the desktop app

Open **Manage versions** (or click the build badge in the header, such as `PTU / 5.0.204.23110`) to manage local installations, switch builds, import/export snapshots, and configure build diffs.

![Manage versions with PTU 5.0.204.23110 open and LIVE 4.10.201.48085 selected as the comparison baseline](images/manage-versions.png)

### Add and index an installation

1. Click **+ Add install…** and pick a folder directly containing `Data.p4k` (`LIVE`, `PTU`, etc.).
2. Electron indexes the archive in a background worker thread, running fully offline once dependencies and the audio decoder are installed.
3. Keep `Data.p4k` accessible for playback; the player reads and decodes each recording in five-second pieces as it is needed, starting with the part that plays first.

The app stores the cue graph, recording metadata, and archive offsets in Electron's IndexedDB. On startup it checks the install path, `build_manifest.id`, `Data.p4k` size, and the file count and directory length in the archive's end records. Matching builds load immediately from cache, and a background check verifies the music bytes a few seconds later (and again whenever `Data.p4k` is modified); if a mismatch is detected, the cached index is forgotten so the next launch re-indexes cleanly. Updated builds re-index automatically while preserving the prior index as the comparison baseline. Catalog format v2 uses index layout 11; to use a build previously indexed in v1, index its original `Data.p4k` again. If the new index cannot be saved (for example, the disk is full), the Library still opens it and the status bar notes that it could not be saved for the next launch.

### Audio vs. Index only versions

- **Audio:** Backed by a remembered folder with a matching `Data.p4k`. Supports Library playback, [Music Logic](music-logic.md), and audio exports.
- **Index only:** Imported from a snapshot or retained after its local folder is removed. Supports browsing cues, inspecting versions and shared stems, and build diffs.

Double-click a row (or select it and click **Open …**) to switch the active build. Without a remembered version, the manager and startup pick the newest build number, whatever its channel.

### Export and import index snapshots

- **Export:** Saves any version's cue graph and metadata as `Music index <label>.json.gz`.
- **Import:** Click **↑ Import index…** or drop a `.json.gz` / `.json` file onto **Manage versions** to add it without closing the active Library.

Snapshot imports and comparisons require v2 indexes. When an imported snapshot matches a local `Data.p4k`, Electron verifies saved recording offsets against a local indexing digest before enabling playback and re-indexes if the digest is missing or differs.

### Reset the desktop cache and storage

**Remove one saved version.** In **Manage versions**, click the build's `✕`, then **Remove?**. If the build is open, switch to another version first. To rebuild it, click **+ Add install…** and select the folder containing that build's `Data.p4k`. For an older build whose archive you no longer have, use **Export** before removal so you can import its index again.

**Find the desktop profile.** On Windows, paste `%APPDATA%\star-citizen-music-player` into File Explorer's address bar. On Linux, open `~/.config/star-citizen-music-player`, or `$XDG_CONFIG_HOME/star-citizen-music-player` if you set `XDG_CONFIG_HOME`. If you launched Electron with `--user-data-dir`, use the folder you supplied. These locations follow [Electron's user data directory](https://www.electronjs.org/docs/latest/api/app#appgetpathname).

**Force a fresh index while keeping your Library and settings.** Quit the player, rename the `recording-indexes` folder inside the profile to `recording-indexes.old`, then reopen the player. That folder holds the checks used to verify recording offsets. The player rebuilds each local installation's index the next time you open it. This also works when you have only one version.

**Reset all desktop storage.**

1. In **Manage versions**, **Export** any index you want to keep but can no longer rebuild. In **Music Logic**, use **Save Log** for any session you want to keep. Save these files outside the profile.
2. Quit the player. In the profile's parent folder, rename the entire profile folder (for example, to `star-citizen-music-player.old`). This keeps a backup of the saved versions in `IndexedDB`, preferences and autosaved sessions in `Local Storage`, remembered install folders in `install.json`, recording checks in `recording-indexes`, and window layout in `window-state.json`.
3. Relaunch the player. **Manage versions** opens with an empty list. Click **+ Add install…** and select your existing `LIVE` or `PTU` folder to index its `Data.p4k`, or choose **↑ Import index…** to browse an exported snapshot.

To undo the full reset, quit the player, move the newly created profile aside, and give the backup its original name. Once you are satisfied with the reset, you can delete the backup to reclaim disk space.

## Web player (`scmusic.auroris.net`)

The hosted player at [scmusic.auroris.net](https://scmusic.auroris.net) (built with `npm run build` and published from `main` by Cloudflare Pages) runs the full player and WebAssembly codecs locally in the browser:

- **Archive access:** Most browsers give a page the picked `Data.p4k` for one visit only, so pick it on each visit for audio playback. Chrome and Edge let the page keep it: the next visit offers **Reopen Data.p4k**, and once Chrome's prompt is answered **Allow on every visit** (it offers that from the third visit on), the archive opens by itself. Matching archives reuse the cached IndexedDB index immediately: only the archive's last 64 KB are read to recognise it, and its music is checked in the background.
- **Index-only browsing:** Open **Manage versions** and select a saved index to browse its catalog without picking `Data.p4k`.
- **Published snapshots:** The site lists the snapshots bundled from `snapshots/` in `/snapshot-list.json`. When the `Data.p4k` you pick is the archive one of them was made from, the player downloads that snapshot and opens with it instead of indexing, checks a sample of its recording offsets against your file, and keeps it as that archive's index. **Manage versions** also lists them: selecting one to open or compare downloads it on demand and caches it in IndexedDB.
- **Archive identity:** An index belongs to an archive of the same size, file count and directory length whose music is where the index says, in both players (see [Archive identity](#archive-identity)). `build_manifest.id` sits outside the selected file, so the web player learns the game build from a published snapshot of the same archive, and shows an archive nobody published by its size.

### Archive identity

An index holds byte offsets into `Data.p4k`, so it is only good for the archive it was made from. Both players recognise that archive the same way: by its **size** and what the end of its ZIP64 central directory says, the **count of its files** and the **length of its directory** (one read of its last 64 KB). Copies of one build share them on any computer, even when the launcher has rewritten files that are not music in one of them, so they take the same index. An index also keeps a fingerprint of its music (`music`: where each recording lies and its first bytes there), which the players check in the background once an index is open, and again whenever the file is modified: an index whose music is not where it says is dropped, and the archive indexed anew.

Beside those two, an index's id carries the **index layout** (raised when the player starts reading something older indexes lack, which makes it build the index anew) and the **game build's id**:

- The desktop app reads the build id and version from the install's `build_manifest.id`, so its builds are named `LIVE / 4.10.201.48085`. It also keys an install by its folder, and re-indexes when the archive changes.
- The web player is handed `Data.p4k` alone. It matches the archive's identity against published v2 snapshots and uses a match to supply the build's id and version, filing the archive under the same id the desktop app would. An archive with no published snapshot has no build id, and is shown as `Data.p4k · <size in GB>`.

Importing a snapshot of an archive you have installed, whichever player exported it, is recognised as that install's index rather than added as a second version.

### Publish a snapshot

For one installation, pass the folder containing `Data.p4k` and `build_manifest.id` directly to `--snapshot`. You can also supply the folder with `--install`. Both forms work without editing `package.json`.

```powershell
npm run extract -- --snapshot "D:\Star Citizen\StarCitizen\LIVE"
npm run extract -- --snapshot --install "D:\Star Citizen\StarCitizen\PTU"
```

To build several snapshots at once, list the install folders under `config.starCitizenInstalls` in `package.json` and run `npm run snapshots` or its alias `npm run build:snapshots`.

```powershell
npm run snapshots
```

All three commands read the channel from the folder name and the game version from `Data.Version` in the manifest. New builds go to `snapshots/<CHANNEL>-<version>.json.gz`. When the channel and version already exist, the builder keeps the existing filename and replaces the file after extraction succeeds. Older builds stay available for comparison.

To save a separate copy, add `--output "my-snapshot.json.gz"` to the `extract` command. The path must be unused. This also works when the installation has no manifest.

Commit the generated files under `snapshots/`. The next site build (`npm run build`) includes them in `snapshot-list.json`. You can also publish a snapshot exported from the desktop app. The site skips v1 snapshots, which you can regenerate from their original archives.

## Compare game builds

1. Open **Manage versions** and select the target Library build (for example, `PTU 5.0.204.23110`).
2. Click **Compare** on a baseline build or snapshot (for example, `LIVE 4.10.201.48085`), verify the direction in the summary strip, and click **Apply comparison** (or **Open …**). Click **Clear** to remove the baseline.

![PTU Library filtered to Vanduul, with six tracks carrying New cue badges in the comparison with LIVE 4.10.201.48085](images/library-comparison.png)

With a baseline active, the Library sidebar shows:

- **Comparison banner** naming the baseline build.
- **Added only** checkbox filtering to new cues and cues with newly indexed recordings.
- **`New cue`** badge on cues absent from the baseline.
- **`+N rec`** badge on cues with new recordings (hover for recording IDs).

## Extract a catalog from the CLI

Use the CLI extractor to write a standalone catalog (copied `.wem` recordings and player metadata) or a compact index file.

### Prerequisites

Requires Node.js 24+:

```sh
npm ci
```

`postinstall` downloads and SHA-256-verifies the pinned `vgmstream` WebAssembly decoder (the release `DECODER_VERSION` in `extractor/decoder.ts` names) into `.extract-tools/vgm-wasm-<version>` (run `npm run extract:setup` if install scripts were skipped). The desktop app and local catalog server use it for on-demand playback; CLI catalog export copies recordings without decoding them.

Allow disk space for the copied `.wem` recordings and standalone `.ogg` tracks (about 3.3 GiB for the 5.0 PTU catalog, plus extra space if `--keep-research` is enabled). Output writes to a sibling staging directory and moves into place atomically, so pass an unused destination path.

### Run extraction

Run `npm run extract -- --help` to see all options. Keep the standalone `--` after `extract` so npm forwards `--install` and `--output` to the extractor. Quote paths that contain spaces.

```powershell
$install = Read-Host 'Folder containing Data.p4k'
$catalog = Read-Host 'New catalog folder'
npm run extract -- --install "$install" --output "$catalog"
```

### CLI flags

| Flag | Required | Effect |
| --- | --- | --- |
| `--setup` | Standalone | Downloads and verifies the `vgmstream` WebAssembly decoder, then exits. |
| `--install <path>` | Unless supplied after `--snapshot` | Folder directly containing `Data.p4k`. |
| `--output <path>` | Except with `--snapshot` | Unused catalog folder or index file. For snapshots, overrides the automatic destination. |
| `--compare <path>` | No | Second folder containing `Data.p4k` for asset and per-bank HIRC diffs (`live-diff.json`, `bank-object-diff.json`). |
| `--keep-research` | No | Retains soundbanks, XML, hierarchies, and research reports alongside the playable catalog. |
| `--index-only` | No | Writes only the JSON catalog index and skips copying recordings and gameplay reference dumps. |
| `--snapshot [folder]` | No | [Publish a snapshot](#publish-a-snapshot) from this folder or `--install`. The default file is gzipped. With `--output`, use a `.gz` suffix for gzip. |

Set `SC_MUSIC_PROFILE=1` to print where an indexing run's time went ([Profiling the index](developing.md#profiling-the-index)).

### Exported catalog contents

- **Player data:** `catalog.json`, `cues.json`, `segments.json`, `nodes.json`, `media.json`, `game-sync.json`.
- **Audio:** Each recording as the game's own Wwise `.wem` file under `audio/`, and standalone jukebox `.ogg` files under `sources/mods/JukeboxMusic/`. `media.json` records each `.wem` file's length in bytes (`bytes`); `catalog.json` marks the format with `"recordings": "wem"`. The export copies recordings without decoding them, so it takes seconds.
- **With `--keep-research`:** Decoded DataCore music records (`datacore.json`), script/mission references (`gameplay-references.json`), original soundbanks under `sources/`, per-bank JSON hierarchies (chunks, HIRC offsets, embedded media, music fields), XML bindings, and optional build diffs.

The Wwise v154 reader targets the archive layout tested with Star Citizen 5.0 PTU; future archive or bank format changes may require extractor updates.

## Browser player from an exported catalog

The player decodes an exported catalog's recordings in the browser. For each five-second piece it sends the server an HTTP range request for that piece's bytes of the `.wem` file and decodes them with the `vgmstream` WebAssembly decoder, so the server only serves static files. Playback starts after one piece per layer.

Point `SC_MUSIC_CATALOG` at an exported catalog directory and start the local HTTP server (binds `http://127.0.0.1:4173`; override port with `PORT`). The server takes the decoder from the one `npm ci` installed:

```powershell
$env:SC_MUSIC_CATALOG = Read-Host 'Exported folder containing catalog.json'
npm start
```

### Mode comparison

| Aspect | Desktop app (Electron) | Web player (`scmusic.auroris.net`) | Local catalog server (`npm start`) |
| --- | --- | --- | --- |
| **Audio source** | On-demand decode from remembered `Data.p4k` | On-demand decode in Web Worker from `Data.p4k` selected per visit | On-demand decode in Web Workers from byte ranges of the `.wem` files in `SC_MUSIC_CATALOG` |
| **Versions & diffs** | **Manage versions**, IndexedDB cache, snapshot import/export, auto re-index | **Manage versions**, IndexedDB cache, published snapshots, snapshot import/export | One exported catalog directory per server run |
| **Build identity** | File size, file count and directory length, with the build id from `build_manifest.id`; installs also by path | File size, file count and directory length, with the build id from a published snapshot of the same archive | Exported catalog metadata |
| **Original recording export** | Decoded PCM WAV (or standalone Ogg) | Decoded PCM WAV (or standalone Ogg) | Decoded PCM WAV (or standalone Ogg) |
