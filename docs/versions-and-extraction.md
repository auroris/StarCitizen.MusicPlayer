# Versions, build comparisons, and browser mode

Manage Star Citizen builds, compare cue and recording additions across versions, share `.json.gz` index snapshots, run the web player, extract catalogs via CLI, and host a local catalog server.

## Manage versions in the desktop app

Open **Manage versions** (or click the build badge in the header, such as `PTU / 5.0.203.55743`) to manage local installations, switch builds, import/export snapshots, and configure build diffs.

![Manage versions dialog showing PTU 5.0.203.55743 open with local audio and LIVE 4.10.201.48085 selected as the comparison baseline](images/manage-versions.png)

### Add and index an installation

1. Click **+ Add install…** and pick a folder directly containing `Data.p4k` (`LIVE`, `PTU`, etc.).
2. Electron indexes the archive in a background worker thread, running fully offline once dependencies and the audio decoder are installed.
3. Keep `Data.p4k` accessible for playback; the player reads and decodes each recording in five-second pieces as it is needed, starting with the part that plays first.

The app stores the cue graph, recording metadata, and archive offsets in Electron's IndexedDB. On startup it checks the install path, `build_manifest.id`, `Data.p4k` size, and the SHA-256 digest of the ZIP64 central directory. Matching builds load immediately from cache; updated builds re-index automatically while preserving the prior index as the comparison baseline. So does a build indexed by an older player whose index lacks what this one reads (the index layout: 8 adds the music's insert effects); older indexes and snapshots still open, and play without what they lack. If the new index cannot be saved (for example, the disk is full), the Library still opens it and the status bar says it could not be saved for the next launch.

### Audio vs. Index only versions

- **Audio:** Backed by a remembered folder with a matching `Data.p4k`. Supports Library playback, [Music Logic](music-logic.md), and audio exports.
- **Index only:** Imported from a snapshot or retained after its local folder is removed. Supports browsing cues, inspecting versions and shared stems, and build diffs.

Double-click a row (or select it and click **Open …**) to switch the active build. To delete an inactive row from IndexedDB, click its `✕`, then **Remove?** to confirm; the status line says whether adding its installation again can rebuild it, or whether it is lost without an exported copy. Without a remembered version, the manager and startup pick the newest build number, whatever its channel.

### Export and import index snapshots

- **Export:** Saves any version's cue graph and metadata as `Music index <label>.json.gz`.
- **Import:** Click **↑ Import index…** or drop a `.json.gz` / `.json` file onto **Manage versions** to add it without closing the active Library.

The repo bundles the [4.10 LIVE index](../snapshots/LIVE-4.10.201.48085.json.gz) for comparing newer builds against LIVE 4.10. When an imported snapshot matches a local `Data.p4k`, Electron verifies saved recording offsets against a local indexing digest before enabling playback and re-indexes if the digest is missing or differs.

## Web player (`scmusic.auroris.net`)

The hosted player at [scmusic.auroris.net](https://scmusic.auroris.net) (built with `npm run build` and published from `main` by Cloudflare Pages) runs the full player and WebAssembly codecs locally in the browser:

- **Per-visit archive access:** Browser file pickers grant single-session access only to the chosen `Data.p4k`, so pick the file on each visit for audio playback. Matching archives reuse the cached IndexedDB index immediately.
- **Index-only browsing:** Open **Manage versions** and select a saved index to browse its catalog without picking `Data.p4k`.
- **Archive identity:** Because `build_manifest.id` sits outside the selected file, builds are keyed by the `Data.p4k` central-directory hash.
- **Published snapshots:** **Manage versions** lists snapshots bundled from `snapshots/` via `/snapshot-list.json`. Selecting one to open or compare downloads it on demand and caches it in IndexedDB.

## Compare game builds

1. Open **Manage versions** and select the target Library build (for example, `PTU 5.0.203.55743`).
2. Click **Compare** on a baseline build or snapshot (for example, `LIVE 4.10.201.48085`), verify the direction in the summary strip, and click **Apply comparison** (or **Open …**). Click **Clear** to remove the baseline.

![Library sidebar showing Compared with LIVE / 4.10.201.48085 with Added only enabled and New cue and recording-count badges](images/library-comparison.png)

With a baseline active, the Library sidebar shows:

- **Comparison banner** naming the baseline build.
- **Added only** checkbox filtering to new cues and cues with newly indexed recordings.
- **`New cue`** badge on cues absent from the baseline.
- **`+N rec`** badge on cues with new recordings (hover for recording IDs).

## Extract a catalog from the CLI

Use the CLI extractor to write a standalone catalog (decoded audio and player metadata) or a compact index file.

### Prerequisites

Requires Node.js 24+:

```sh
npm ci
```

`postinstall` downloads and SHA-256-verifies the pinned `vgmstream` WebAssembly decoder (the release `DECODER_VERSION` in `extractor/decoder.js` names) into `.extract-tools/vgm-wasm-<version>` (run `npm run extract:setup` if install scripts were skipped).

Allow room for decoded audio and temporary WEM files during conversion. The measured 5.0 PTU catalog contains about 9.4 GiB of decoded audio and 3.3 GiB of raw WEMs. Output writes to a sibling staging directory and moves into place atomically, so pass an unused destination path.

### Run extraction

```powershell
$install = Read-Host 'Folder containing Data.p4k'
$catalog = Read-Host 'New catalog folder'
npm run extract -- --install "$install" --output "$catalog"
```

### CLI flags

| Flag | Required | Effect |
| --- | --- | --- |
| `--setup` | Standalone | Downloads and verifies the `vgmstream` WebAssembly decoder, then exits. |
| `--install <path>` | Yes | Folder directly containing `Data.p4k`. |
| `--output <path>` | Yes | Unused destination directory (or `.json` path with `--index-only`). |
| `--compare <path>` | No | Second folder containing `Data.p4k` for asset and per-bank HIRC diffs (`live-diff.json`, `bank-object-diff.json`). |
| `--keep-research` | No | Retains soundbanks, XML, hierarchies, and research reports alongside the playable catalog. |
| `--index-only` | No | Writes only the JSON catalog index and skips copying recordings and gameplay reference dumps. |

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
| **Build identity** | Path, `build_manifest.id`, file size, central-directory hash | Central-directory hash | Exported catalog metadata |
| **Original recording export** | Decoded PCM WAV (or standalone Ogg) | Decoded PCM WAV (or standalone Ogg) | Decoded PCM WAV (or standalone Ogg) |
