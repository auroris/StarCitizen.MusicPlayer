# Versions, build comparisons, and browser mode

Manage multiple Star Citizen installations in the desktop player, compare cue and recording additions between game builds, share compressed `.json.gz` index snapshots, extract full catalogs from the CLI, and run the local browser player.

## Manage versions in the desktop app

Click **Manage versions** (or click the build badge in the header, such as `PTU / 5.0.203.55743`) to add installations, switch builds, import or export index snapshots, and configure build comparisons.

![Manage versions dialog showing PTU 5.0.203.55743 open with local audio and LIVE 4.10.201.48085 selected as the comparison baseline](images/manage-versions.png)

### Add and index an installation

1. Select **+ Add install…** and pick a folder that directly contains `Data.p4k` (such as `LIVE` or `PTU`).
2. Electron indexes the archive in a background worker thread while displaying progress in the header bar. Once Electron and the audio decoder are installed, indexing and playback run completely offline.
3. Keep the game archive accessible while listening: playback reads the needed recordings directly from `Data.p4k` and decodes them to PCM WAV on demand, caching recently used recordings in memory.

The desktop app stores the cue graph, recording metadata, and archive offsets in Electron's **IndexedDB**. On launch it checks the installation path, `build_manifest.id` build ID, `Data.p4k` size, and a SHA-256 digest of the ZIP64 central directory. Matching installations reuse their cached index immediately. When a game update changes `Data.p4k`, the app re-indexes the updated build, preserves the previous index for that installation, and automatically compares the new build against it.

### Audio vs. Index only versions

Each saved entry in **Manage versions** displays a status pill:

- **Audio:** Backed by a remembered local installation folder containing the matching `Data.p4k`. Supports full Library playback, [Music Logic](music-logic.md), and audio downloads.
- **Index only:** Imported from a snapshot or kept after removing its local game folder. Lets you browse cues, inspect versions and shared stems, and compare builds; playback requires the matching game archive.

Double-click any row (or select it and click **Open …**) to switch the active Library version. Click `✕` on any non-active version to remove it from the local database.

### Export and import index snapshots

- **Export:** Click **Export** on any saved version to save its complete cue graph and metadata as a gzip-compressed file (`Music index <label>.json.gz`).
- **Import:** Click **↑ Import index…** or drag and drop a `.json.gz` or `.json` snapshot file onto the **Manage versions** dialog. The snapshot is added to the local database and selected in the dialog while keeping your current Library open until you choose to open it.

The repository includes the [4.10 LIVE index](../snapshots/LIVE-4.10.201.48085.json.gz) so you can import it directly and compare newer builds against LIVE 4.10 without keeping both installations on disk.

When an imported snapshot matches a locally installed `Data.p4k`, Electron verifies the saved recording offsets against a local indexing digest before enabling playback, and re-indexes from the archive if the digest is absent or differs.

## Compare game builds

1. Open **Manage versions**.
2. Select the target Library build (for example, `PTU 5.0.203.55743`).
3. Click **Compare** on an older build or imported snapshot (for example, `LIVE 4.10.201.48085`). The comparison summary strip confirms the direction (`Highlight additions in PTU 5.0.203.55743 since LIVE 4.10.201.48085`).
4. Click **Apply comparison** (or **Open …** if switching Library versions). Click **Clear** to remove the baseline.

![Library sidebar showing Compared with LIVE / 4.10.201.48085 with Added only enabled and New cue and recording-count badges](images/library-comparison.png)

When a comparison baseline is active, the Library sidebar displays:

- **Comparison banner** naming the baseline build (`Compared with LIVE / 4.10.201.48085`).
- **Added only** checkbox filtering the list to new cues and cues containing newly indexed recordings.
- **`New cue`** badge on cues absent from the baseline build.
- **`+N rec`** badge on cues that contain newly indexed recordings; hover over the badge to read the new recording IDs.

## Extract a catalog from the CLI

Use the command-line extractor to export a standalone catalog directory (for browser playback, offline archival, or inspecting decoded soundbanks and game references) or a compact index file.

### Prerequisites

Install Node.js 22.15 or newer and install dependencies from the repository root:

```sh
npm ci
```

The `postinstall` script downloads the pinned `vgmstream` r2168 WebAssembly decoder into `.extract-tools/vgm-wasm-r2168` and verifies its SHA-256 digest. If install scripts were skipped, run `npm run extract:setup` explicitly.

Allow disk space for a full export (about 12 GB for a tested Star Citizen 5.0 PTU build). The extractor writes to a staging directory beside your destination and moves it into place on completion, so pass an unused output path to keep any existing catalog intact.

### Run extraction

In PowerShell:

```powershell
# Choose the folder directly containing Data.p4k and an unused output directory
$install = Read-Host 'Folder containing Data.p4k'
$catalog = Read-Host 'New catalog folder'
npm run extract -- --install "$install" --output "$catalog"
```

### CLI flags

| Flag | Required | Effect |
| --- | --- | --- |
| `--setup` | Standalone | Downloads and verifies the `vgmstream` WebAssembly decoder, then exits. |
| `--install <path>` | Yes | Folder directly containing `Data.p4k`. |
| `--output <path>` | Yes | Unused destination folder (or `.json` file path with `--index-only`). |
| `--compare <path>` | No | Second folder containing `Data.p4k` to include asset and per-bank HIRC object diffs (`live-diff.json`, `bank-object-diff.json`). |
| `--index-only` | No | Writes only the JSON catalog index to `--output` and skips audio conversion and gameplay reference dumps. |

### Exported catalog contents

A full export produces:

- **Player data:** `catalog.json`, `cues.json`, `segments.json`, `nodes.json`, `media.json`, and `game-sync.json`.
- **Audio:** Playable FLAC and multichannel WAV recordings under `audio/`, original `.wem` files, and standalone jukebox `.ogg` recordings under `sources/mods/JukeboxMusic/`.
- **Recovered game data:** Decoded DataCore music records (`datacore.json`), gameplay script/mission music references (`gameplay-references.json`), original soundbanks under `sources/`, per-bank JSON hierarchies (chunk directory, HIRC object offsets, embedded-media locations, and recovered music fields), XML bindings, and build diffs (`live-diff.json`, `bank-object-diff.json`).

The Wwise v154 reader targets the archive layout tested with Star Citizen 5.0 PTU; future game archive or bank format changes may require an extractor update.

## Browser player from an exported catalog

After running `npm ci` and exporting a catalog, point `SC_MUSIC_CATALOG` at the exported folder and start the local HTTP server.

In PowerShell:

```powershell
$env:SC_MUSIC_CATALOG = Read-Host 'Exported folder containing catalog.json'
npm start
```

Open `http://127.0.0.1:4173` in a modern browser. Set the `PORT` environment variable to bind a different local port, and press `Ctrl+C` to stop the server.

### Desktop vs. browser mode

| Aspect | Desktop app (Electron) | Browser player (`npm start`) |
| --- | --- | --- |
| **Audio source** | Reads and decodes `Data.p4k` on demand | Streams pre-converted FLAC, WAV, and Ogg files from `SC_MUSIC_CATALOG` |
| **Version switching & build diffs** | Built-in **Manage versions** dialog, IndexedDB store, and snapshot import/export | Serves one exported catalog directory per server run |
| **Original recording downloads** | Decoded PCM WAV (or Ogg for standalone jukebox tracks) | Exported FLAC, WAV, or Ogg |
| **Saved mixes** | Stored in Electron's IndexedDB profile | Stored separately in the browser's IndexedDB origin storage |
