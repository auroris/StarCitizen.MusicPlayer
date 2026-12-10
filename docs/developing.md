# Developing and releasing

Development setup, tests, smoke harness, architecture map, security boundaries, and release packaging.

## Local development

Requires Node.js 24+ (`.nvmrc` pins the major version). Node 22 is not supported: its zstd decoder truncates multi-frame `Data.p4k` entries, so `extractor/archive.ts` refuses to load on it. The desktop app is unaffected by your local Node version because Electron 45.6.1 bundles its own Node 24.23.0.

```sh
npm ci
npm run desktop
```

`postinstall` runs `node extractor/run.ts --setup` to download and SHA-256-verify the pinned `vgmstream` WebAssembly decoder. The release is pinned once, as `DECODER_VERSION` in `extractor/decoder.ts`; `package.json` `build.files` must name the same `.extract-tools/vgm-wasm-<version>/` folder, which `test/unit/extractor/decoder-pin.test.js` checks.

### Unit tests

```sh
npm test
```

Runs `node --test` on `test/unit/**/*.test.js` and the component models' tests beside them (`src/ui/**/*.test.ts`), against lightweight fixtures (no Star Citizen installation required): archive indexing, Wwise bank parsing, cue-graph assembly, audio conversion, piece cutting and the decoded-audio store, desktop IPC/protocol/server routing, the hosts' catalog loading and desktop startup, the signal stores, the view models, Wwise curves/sync points, insert effects, the Music Logic runtime and session, and window-state persistence. Nothing here needs a DOM: what a component draws is tested in a browser (below).

- **Helpers (`test/helpers/`):** `memory-storage.js` (Web Storage stand-in), `bank-builder.js` (Wwise HIRC writer), `p4k-builder.js` (a made-up `Data.p4k`, packed and encrypted entries included), `music-archive.js` (the files of a tiny game archive with music in it), and Music Logic fixtures/fakes.
- **Golden replay (`test/unit/music-logic/music-engine-golden.test.js`):** Hashes 20 engine scenarios to detect replay drift; re-record intentional engine changes with `GOLDEN_PRINT=1`.

### Type checking

```sh
npm run typecheck
```

The checker runs in strict mode across the application, CLI, desktop app, and workers. Node 24 runs the TypeScript sources directly. Use erasable syntax and import types with `import type`. Every host runs the same renderer build (`browser/build-renderer.ts`): the static web player and the exported catalog site bundle it at build time, the packaged desktop app ships it in `renderer/` (`npm run build:renderer`), and the local server and the desktop app run from a checkout build it in memory, again on each page load, so a reload shows an edit. The files they serve are a closed list, `desktop/renderer-files.ts`.

Catalog format v2 writes Wwise IDs and numeric fields as JSON numbers. Their shared definitions, `Id` and `Decimal`, live in `types/catalog.d.ts`. JSON object keys and synthetic Library choices such as `part:123` still use text.

`browser/build.js` passes esbuild an empty `tsconfigRaw`, so the checker's settings never change the bundles.

### Styles

`src/ui/app.ts` imports `styles/index.css` first. Its three imports supply theme tokens, base layout and bare element defaults, in that order. All palette values live in `styles/tokens.css`. All hosts serve the CSS emitted alongside the page bundle at `/style.css`. The static player and its song pages version this link with the build ID.

Put a component’s rules in `Name/Name.module.css` and make `import * as styles from "./Name.module.css";` the last import in `Name.tsx`. Use `styles.root` and other camelCase class names on elements that component renders. Use native or ARIA attributes for state where they fit and `data-*` for other state. Keep model files free of CSS imports. esbuild flattens native nesting and fails the build for a missing class accessed through the namespace. The convention tests (`test/unit/ui/css-conventions.test.js`) check module ownership, class usage, local selectors, and palette tokens.

Use Button for standard actions. Composite controls such as tabs and version pills render the native button they style and spread `buttonProps` from the same primitive. Both use the same default button type, size, variant and ARIA behavior. Pass a class to a child for placement. Expose a variant or a documented custom property for a different appearance.

For a manual comparison, run the first two commands on the starting revision and the next three after the change. Use fresh capture directories outside the checkout, with the same Chromium installation for both runs.

```sh
npm run build
node test/tools/style-diff.js capture ../styles-before

npm run build
node test/tools/style-diff.js capture ../styles-after
node test/tools/style-diff.js diff ../styles-before ../styles-after
```

The tool mounts each component fixture and opens the built player on the browser tests' small archive. It records computed properties by DOM path, including generated content and modal backdrops. The diff reports page, element, property and both values. Playwright's behavioural tests remain the CI check.

### Browser tests

```sh
npm run test:browser                          # builds dist/web, then runs every flow in Chromium and Firefox
npx playwright test --project=chromium        # one browser, on the last build
npx playwright test conventions               # one file
```

`test/browser/` drives the real player in real browsers with Playwright, and each component's `*.spec.ts` drives it alone on a component page (`test/browser/component-page.js` bundles its `*.page.tsx` fixture with esbuild and sets it into a bare page; no server). The flows are the definition of the player's behaviour: the conventions (selecting does not play, Enter or a double-click plays from the start, Space is play/pause, Up/Down step tracks, Left/Right step versions, a focused control keeps its keys), the track list, versions, history and page links, the mixer and game state, Music Logic, and the dialogs. They find elements the way a person does, by role, label and text, never by id or class, so they outlast changes of markup.

- **Hosts:** the web player is served from `dist/web` (`serve.js`) and opens the made-up archive through its own file input. The local catalog server (`server.ts`) runs on the same archive's exported catalog (`serve-local.js`). The desktop app (`desktop.spec.js`, project `desktop`) is launched from the checkout with a temporary profile that names the made-up install, and driven over the DevTools protocol; with `SC_DESKTOP_APP` set to a packaged app's executable (`npx electron-builder --linux dir`), that is launched instead. On Linux it needs a display: `xvfb-run -a npx playwright test`. `npm run smoke` remains the check on a real install.
- **Fixture:** `test/browser/fixture/archive.js` writes a small `Data.p4k` into `test-results/` before each run. Beside a lone sound (Theme) it holds one interactive-music cue: a switch over the state group Situation picks Calm (a looping playlist of two segments, so two versions) or Combat (its own segment, then Calm's first, once). Each segment has two layers; Calm's first layer is 6 dB down in Combat and its second follows the game parameter Intensity. Every recording is a tone the decoder really plays.
- **Audio** is asserted, not heard: the flows read what the transport shows. Chromium runs with `--mute-audio`, Firefox at zero volume, both with autoplay allowed.
- A test marked `test.fail` records a known bug; it starts failing (and so passing the run no longer) the day the bug is fixed, and the mark comes off then.
- The browsers are the ones Playwright installs (`npx playwright install chromium firefox`), at the version `@playwright/test` pins.

### Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request: `npm run typecheck`, `npm test`, `npm run build`, the browser tests in Chromium and Firefox and on the desktop app from source, then packs the Linux app unsigned (`electron-builder --linux dir`) and runs the desktop tests on it. It deploys nothing. A failed run keeps the Playwright report and traces as an artifact.

### Desktop smoke test

```sh
npm run smoke
npm run smoke -- --shots test-results/smoke   # capture the smoke test's Music Logic screens
npm run smoke -- --keep                # leave Electron open after the run
```

`test/smoke/desktop.js` (excluded from `npm test`) runs real end-to-end checks against the Electron app over Chrome DevTools Protocol using real mouse/key input, muted audio, and `window.scMusic.session.snapshot()`. It requires a display and a desktop profile with an indexed Star Citizen install whose `Data.p4k` is still on disk.

The harness copies `%APPDATA%\star-citizen-music-player` (override with `SC_MUSIC_SMOKE_PROFILE`), omits caches, launches Electron with a temporary `--user-data-dir`, and tears down and deletes the copy afterward so open instances and real profiles remain untouched. Exits `77` when skipped (no usable profile/audio) and `1` on failure.

Coverage includes:

- Clean startup with zero console errors or uncaught exceptions.
- [Music Logic](music-logic.md) transport (**Begin**, pause/resume, segment and session seek, stop/play), row actions (**Continue**, **Finish**, **Hold**), predicted next track, and shortcuts (`W`, `Space`, `1`).
- **Where next** viewport bounds, filtering, hover previews, immediate and last-decision-point picks, **Keep open** tracking, earlier-row inspection, and **Follow playback**.
- Seek-bar markers (decision points, cues, landing points), **Changes apply** (`Next bar` deferral, slider drags), startup input persistence, **Play in Music Logic** handoff from Library, and `FADING OUT` overlaps.
- **Save Log** / **Load Log** round-trips and non-silent stereo offline renders via `session.render()`.
- Main-thread timing summary for key operations, flagging anything over 16 ms or 50 ms.

### Profiling the index

Opening and indexing an archive is timed by stage, with what each stage read and unpacked (`extractor/profile.ts`). Nothing is printed unless asked for:

| Where | How to ask | Where it prints |
| --- | --- | --- |
| Web player | Open the page with `?profile`, or run `localStorage.setItem("sc-music-profile", "1")` in the console once (it outlasts reloads; `removeItem` turns it off), then pick `Data.p4k` | The browser console: a table, then an `Archive profile:` line of JSON to copy. Each worker stage also shows as an `archive: <stage>` measure in a Performance recording |
| Desktop app | `$env:SC_MUSIC_PROFILE = "1"; npm run desktop`, then add or re-index an install | The terminal the app was started from |
| CLI | `$env:SC_MUSIC_PROFILE = "1"; npm run extract -- --install <folder> --index-only --output <file>` | The terminal |

The stages, in order:

| Stage | What happens |
| --- | --- |
| `locate`, `directory`, `hash` | The ZIP64 records are found, the central directory read and (web player) hashed. This is all a saved or published index costs. |
| `adopt` | Web player: a sample of a published index's recording offsets is checked against the file. |
| `parse` | The central directory becomes the list of audio files. Recordings, which are named by number and are most of that list, are only noted by their number here; a name and an entry are made of one when it is asked for. Only an index build needs this stage. |
| `scan` | Game audio XML files are read for music triggers and readable names (`discovery.ts`). |
| `dump` | The music soundbanks are read and parsed. |
| `catalog` | Cues are assembled from triggers and bank objects. Reads in this row mean the index went through every other soundbank looking for a recording no `.wem` file holds; the `otherBanks` note names the recordings that sent it there. |
| `desktop_media` | Each recording's head is read for its format, length, loop points and silence. |

The columns beside a stage's time count its reads of the archive (`reads`, `read MB`, `read ms`) and, for packed entries, decryption and decompression. The page's own rows (`open archive`, `find index`, `download index`, `build index`, `save index`, `start player`) bracket the worker's. The `index` note counts what the run met: XML files read and parsed, soundbanks, music soundbanks, recordings.

Read counts matter more than megabytes in the web player. A `FileReaderSync` read is a round trip to the browser's own process: about 0.3 to 0.4 ms in Chromium whether it carries thirty bytes or sixty thousand, about 1.5 ms for a megabyte, and about 0.4 ms per megabyte once a read is tens of megabytes long. So the archive is read in few, larger reads:

- an entry comes with its local header in one read (`readEntry` in `extractor/archive-entry.ts`);
- each round of the index (the XML files the scan reads, the music soundbanks, the recordings' heads; `extractor/rounds.ts`) is planned from the central directory and read ahead, eight reads at once, those lying close together in the archive in one read (`extractor/gathered-reads.ts`);
- a recording's head comes with its local header in one read (`peekEntry`), and the audio the index only steps over is not read at all.

If `scan` still shows about one read per XML file, the build has those files scattered through the archive; if `catalog` shows reads, see the `otherBanks` note.

### Measuring without a real archive

`test/perf/` holds scripts for timing the index and the web player's first visit where the game's archive is not at hand. They are run by hand and are not part of `npm test`; each says more at its top.

| Script | What it does |
| --- | --- |
| `node test/perf/make-archive.js <folder>` | Writes a made-up `Data.p4k` shaped like the game's: 1.2 million entries, a 330 MB directory, 1,200 game-audio XML files, 800 soundbanks and 300 music recordings, about 1.1 GB in all. With `--small`, a 10 MB one whose two recordings really play. It never writes over an existing file. |
| `node test/perf/first-visit.js <Data.p4k>` | Serves `dist/web` and times a first visit, in which the page builds its own index: the total, the profile's stages and a hash of the catalog. Open the address it prints, or pass `--firefox` to have it run headless Firefox on an empty profile. An archive over 4 GB, such as the game's, cannot be fetched into a browser, so the page waits for it to be picked on the player's own file input instead (also `--pick`). `--site`, `--port` and `--label` serve another checkout's build beside it. `--keep` leaves the saved indexes alone, to time a visit that finds one (drive a browser whose profile outlasts it). |
| `node --expose-gc test/perf/directory.js` | Times reading a directory the size of the game's and what discovery makes of its names, with recordings made into names and with them kept by number, under Node's `Buffer` and the web worker's. |
| `node test/perf/aes.js` | Times the web worker's AES by entry size, beside Node's own. |
| `node test/perf/head-reads.js <Data.p4k> <catalog.json>` | Times many small reads spread over a picked archive, one at each recording a CLI `--index-only` catalog names: one after another, several at once, from several workers, and (with a list of `--size`s) at several window sizes. |
| `node test/perf/xml-kernel/differential.js <install>...`, `fuzz.js [count] [install]` | Check `extractor/xml-kernel.c` against fast-xml-parser (`extractor/xml-oracle.ts`) on every XML file of an install, and on made-up and spoiled files that it must always come back from with whole records. Run both after `npm run build:wasm` or any change to fast-xml-parser. |
| `node --expose-gc test/perf/directory-walk.js` | Times reading a directory the size of the game's with `extractor/directory-walk.c` walking it and testing its names, against walking it and testing every name in script, under Node's `Buffer` and the web worker's. |

To compare two versions of the code, build each in its own checkout (`npm run build`), serve each with `first-visit.js` on its own port, and run them by turns several times. Two builds that print the same catalog hash made the same catalog; for the CLI, compare the files `--index-only` writes. The desktop app's path is checked by `test/unit/desktop/desktop-index.test.js`, which runs its install identification and index worker on a made-up install and compares the result with the CLI's snapshot.

What these numbers are worth:

- Timings of the same code differ by a fifth and more between runs on a machine that is doing anything else, so compare within one sitting and quote ranges.
- The made-up archive has 300 music recordings where the game's archives have about 3,450, and 1,200 XML files where they have about 2,450.
- The browser reads a fetched archive from its own store, not from a disk.
- `first-visit.js` and `head-reads.js` take the game's own `Data.p4k` the same way, picked from disk; Playwright's `setInputFiles` can pick it.

## Architecture and source map

The desktop app, static web player, and local catalog server share the front-end (`src/`, built by `browser/build-renderer.ts`) and archive/Wwise pipeline (`extractor/`):

```mermaid
flowchart LR
    P4K["Data.p4k"] --> EXT["extractor/ (archive, bank, cue-graph, catalog)"]
    EXT --> WK["desktop/index-worker.ts + install-service.ts"]
    EXT --> BWK["browser/archive-worker.ts"]
    EXT --> CLI["extractor/run.ts (CLI export)"]
    WK --> MAIN["desktop/main.ts (scmusic://player)"]
    P4K --> AUD["desktop/audio-service.ts (on-demand decode)"]
    AUD --> MAIN
    CLI --> SRV["server.ts (http://127.0.0.1:4173)"]
    MAIN --> UI["src/ (Library, Mixer, Music Logic)"]
    BWK --> UI
    SRV --> UI
```

| Area | Entry files and responsibilities |
| --- | --- |
| **Archive indexing** | `extractor/catalog.ts` orchestrates discovery (`discovery.ts`, `archive.ts`, and `xml-kernel.c` with `xml-kernel.ts`, which read what the scan needs of the game-audio XML in WebAssembly built with clang by `npm run build:wasm`), bank parsing (`soundbanks.ts`, `bank.ts`, `bank-enums.json`), XML trees (`xml.ts`, by the kernel; `xml-oracle.ts` is fast-xml-parser, a development dependency kept to check it), cue assembly, and recording lookup (`recordings.ts`, which reads only each recording's head). It reads the music banks first and the game's other banks only when a recording is still to be found in one. `archive.ts` uses `zip64-directory.ts`, `central-directory.ts` (with path-traversal guards), `name-test.ts` (which names are audio, told from a name's bytes before it is made a string), `directory-walk.c` with `directory-walk.ts` (the records walked and their names so tested in WebAssembly built by `npm run build:wasm`), `numbered-names.ts` (the recordings, kept by their number in the directory's own bytes and made into names and entries only as they are asked for), `p4k-entry.ts`, `archive-entry.ts` (how an entry is located, read whole or read in part), `gathered-reads.ts` (neighbouring reads made as one), `zstd-frames.ts`, `build-manifest.ts`, `fnv.ts` (Wwise short-ID hash), and `music-suite.ts`. `src/catalog/catalog-format.ts` holds `INDEX_LAYOUT` and `CATALOG_VERSION`, `snapshot.ts` writes an index as a snapshot, and `profile.ts` times the stages (see [Profiling the index](#profiling-the-index)). |
| **Soundbank parser** | `extractor/bank.ts` facades `bank-reader.ts` (`Reader` + field layout DSL), `bank-blocks.ts` (properties, RTPC curves, states, effect lists, node base), `bank-music.ts` (tracks, meter, stingers, transitions, playlists, switch trees), `bank-objects.ts` (per-HIRC parsers, including the Parametric EQ, Gain, and Flanger parameter blocks of effect objects), `bank-settings.ts` (`Init.bnk`), `bank-chunks.ts` (`scanBank`), and `bank-layout.ts` (the sizes stepped over, slot flags, and plug-in blocks). |
| **Cue graph** | `extractor/cue-graph.ts` merges trigger bindings and bank parse results in archive path order for deterministic duplicate resolution. |
| **CLI export & codecs** | `extractor/run.ts` (`cli-options.ts`, `staged-output.ts`), `export.ts` (`datacore.ts`, `bank-diff.ts`, `artifacts.ts`), which copies recordings out as `.wem` files, and the desktop app's decoding (`wem-decoder.ts`, `decoder.ts`, `audio.ts`, `audio-worker.ts`, `worker-rpc.ts`, `audio-job.ts`). |
| **Static web build** | `browser/build.js` bundles `src/` and copies `public/`, `vgmstream` WASM, `@bokuweb/zstd-wasm`, gzipped `@ffmpeg/core`, and `snapshots/` (`/snapshot-list.json`) into `dist/web`, which Cloudflare Pages publishes (see [Static web deployment](#static-web-deployment)). Each build places the player bundle (including song routes), workers, and codec files under a fresh `/assets/<build-id>/` URL. The homepage and song pages revalidate on each visit. `src/hosts/web.ts` manages the `Data.p4k` file picker (drawn by `src/ui/shell/CatalogGate`) and IndexedDB cache; `browser/archive-index.ts` picks the index a picked archive opens with (one saved here, a published snapshot of the same archive from `browser/published.ts`, or one built now); `browser/archive-worker.ts` reads, indexes and decodes `Data.p4k` in a Web Worker via `FileReaderSync`, knowing the archive by its end records (size, file count and directory length), and `browser/music-worker.ts` fingerprinting the music where the index says it is, in the background, to check the index it opened with (`browser/music-check.ts`, `extractor/music-fingerprint.ts`; `browser/web-hosts.ts` says how the file is had), its steps being `browser/archive-session.ts` (which runs under Node in tests); `browser/aes.ts` decrypts the archive's encrypted entries in a small WebAssembly function it assembles itself, since the browser's own AES only answers asynchronously; `browser/buffer.ts` is the worker's `Buffer`; `browser/versions.ts` wires published snapshots into **Manage versions**. `browser/build-catalog.ts` builds the player for an exported catalog into `dist/catalog-site`, using `browser/bundle-decoder.ts`, `browser/bundle-encoder.ts`, `browser/site-assets.ts`, `browser/site-origin.ts`, and `browser/song-pages.ts`. |
| **Desktop shell & IPC** | `desktop/main.ts` registers `scmusic://player`, single-instance locking, CSP, permission/navigation denials, and `window-state.ts`. Pure routing/header helpers live in `app-routes.ts` and `http-policy.ts` (shared with `audio-service.ts` and `server.ts`). `preload.cjs` exposes the `desktopMusic` IPC bridge. |
| **Desktop installs & audio** | `desktop/install.ts` identifies `Data.p4k` and `build_manifest.id` (the archive's size, file count and directory length from its end records; `install-service.ts` checks the music's fingerprint in the background). `install-service.ts`, `index-worker.ts`, and `entry-digest.ts` handle background indexing and offset verification. `audio-service.ts` decodes recordings on request, whole with HTTP byte ranges or piece by piece (`/data/<recording>?from=<frame>&frames=<count>`, answered with an `X-Audio-Piece: start frames total` header); `atomic-write.ts` writes settings safely. |
| **Local catalog server** | `server.ts` (`createHandler` / `createServer`) and `server-routes.ts` serve the renderer build (built from `src/` in memory, rebuilt on each page load), `SC_MUSIC_CATALOG`, `@ffmpeg/core`, and the audio decoder (`/decoder/`, made from the installed `vgmstream`) with byte-range streaming and CSP headers. The page decodes the catalog's `.wem` files from those byte ranges. |
| **Library & Wwise mixer** | `src/catalog/library.ts` builds the cues and `src/ui/library/TrackList/` renders the track list and its diff badges, `src/ui/library/LibraryDetail/` the detail panel (transport, version bar, game state, mixer desk, timeline) and `src/ui/library/VersionsPane/` the Versions pane; mix and game state edits are the library store's actions (`src/state/library.ts`). In `src/audio/`, `wwise.ts` evaluates curves, gain, sync points, fades, and which insert effects a track inherits (`effectSlots`); `engine.ts` drives Web Audio playback/metering using `engine-policy.ts`, `engine-automation.ts`, `engine-levels.ts`, and `engine-effects.ts` (the Parametric EQ, Gain, and Flanger as Web Audio nodes, per track between its layer gain and its faders, the Flanger's LFO shared by a voice's tracks), on audio that `recordings.ts` decodes in pieces (see [Audio in pieces](#audio-in-pieces)). |
| **Pathbuilder** | Pathbuilder’s graph, family analysis and route search live in `src/music-logic/pathbuilder/`. The session arms each route hop in `src/music-logic/session/route.ts`. Playlist draw replay and substitution live in `src/music-logic/engine/catalog.ts` and `engine.ts`. The window, Chains browser and layout live in `src/ui/live/MusicLogic/Pathbuilder/`. |
| **Music Logic runtime** | Layered design under `src/music-logic/`: `model.ts` (pure Wwise model); `engine/engine.ts` + `engine/{catalog,timeline,sync,envelope,gamesync}.ts` (deterministic integer-sample runtime, `preview()`, `MusicTimeline` seek/snapshot); `host/host.ts` + `host/policy.ts` (Web Audio rendering, the claims for what plays and what is expected next, offline mixdown); `session/session.ts` + `session/{run,names,schedule,start,transport,playback,view,audition,record,voices,points,undo,log,sync}.ts` (session state, branching, undo/redo, saved logs); `advisor.ts` (Star Citizen heuristics); `src/ui/live/MusicLogic/` (the view, as Preact components), `src/ui/live/setup.ts`, and `src/state/live.ts`, `live-structure.ts`, `live-families.ts`, and `live-autosave.ts` (the store and persistence). |
| **Front-end** | `src/` is split by area, and imports point one way (`test/unit/import-direction.test.js`): the domain areas (`audio/`, `music-logic/`, `catalog/`, `export/`, `workers/`) import none of the rest; `state/` imports the domain; `hosts/` imports state and the domain; `ui/` imports all of them. **Hosts** (`src/hosts/`): what the page the app runs in can do, as a `Host` object (`types/hosts.d.ts`) whose missing members mean "cannot": `web.ts` (the archive picked and indexed in a worker, IndexedDB versions, song pages), `desktop.ts` (with `desktop-catalog.ts` and `desktop-startup.ts`: the install or a saved index through the preload bridge), `server.ts` (with `server-catalog.ts`: the catalog served under `/data/`, and, built for the exported-catalog site with the `SONG_SITE` define, song pages). **Entries:** `browser/start.ts` for the web player and `src/ui/entry.ts` for the desktop app and the local server; each makes its host, builds the state (`src/state/app-state.ts`) and calls `start(state)` in `src/ui/app.ts`, which wires the stores, the engine pump (`src/audio/pump.ts`, every 80 ms, shown or hidden) and the frame clock (`src/ui/frame.ts`, on the display's frames while shown), and renders one `App` (`src/ui/App`) into `index.html`'s `#root`. **State** lives in signal stores under `src/state/` (`status`, `shell`, `layout`, `panes`, `catalog`, `browse`, `library`, `playback`, `live`, `version-manager` with `version-dialog`'s actions, `exporter`, `prefs`); components read them. **Components:** under `src/ui/`, a folder is a component, holding its `.tsx`, its optional `.module.css` (the view’s last import), its `model.ts` with a Node test, and a `*.spec.ts` with a `*.page.tsx` fixture; children nest in their parent's folder and what several share is in `ui/primitives/`. The flat files left under `src/ui/` are wiring and models, not views: `app.ts`, `entry.ts`, `app-context.ts`, `frame.ts`, `use-frame.ts`, `memo.ts`, `shortcuts.ts` (the one keydown listener), `library/{shortcuts,links,variation-model}.ts`, `live/{setup,keys,removal,view-model}.ts`, `shell/media-session.ts` and `primitives/ui.ts`. esbuild combines the global defaults and component modules into the linked `style.css`. Exports: `src/state/exporter.ts`, `src/export/downloads.ts`, `src/export/encode-args.ts`, `src/audio/wav.ts`, and `src/workers/encode-worker.ts` handle WAV/MP3/Vorbis/Opus. |
| **Version manager** | `src/hosts/desktop-catalog.ts`, `src/hosts/desktop-startup.ts`, `browser/versions.ts`, `src/catalog/version-store.ts`, `src/catalog/version-list.ts`, `src/state/version-manager.ts`, `src/state/version-dialog.ts`, `src/ui/versions/VersionManager/`, `src/catalog/index-snapshot.ts`, and `src/catalog/index-progress.ts` manage IndexedDB versions, snapshots, and diffs. |

### Audio in pieces

Recordings decode in five-second pieces (`PIECE`, 240,000 frames), so playback starts after one piece per layer and reads only that piece's bytes from `Data.p4k`.

- **Cutting (`src/audio/wem-pieces.ts`):** A Wwise Vorbis recording's seek table maps a packet to its first frame about every thousand frames. `decodePiece` reads the recording's head once (format, seek table, codebooks), then the packets covering the frames asked for, wraps them as a short recording, has `vgmstream` decode it, and trims to the exact frames. Pieces decoded this way are identical to the same frames of a whole decode.
- **Decoder (`src/audio/vgmstream.ts`):** The one module that holds `vgmstream`. `decode(key, recording, want, encoded)` answers every request for a recording, a piece or all of it, with a fresh runtime per decode. It reads through `recording`, `{ size, read(start, length) }`, and is the same for every source of bytes. Node makes its runtimes in `extractor/wem-decoder.ts`; browser workers call `createVgmRuntime`, which `browserRuntime` (`extractor/decoder.ts`) generates from the verified `vgmstream-cli.js`.
- **Readers:** Each source gives the decoder the same `{ size, read }`. `recordingReader` (`extractor/archive-entry.ts`) reads byte ranges straight out of `Data.p4k` for entries stored uncompressed, which all music recordings are, from disk in the desktop app's `audio-worker.ts` and from the picked file in `browser/archive-worker.ts`. `httpRecording` (`src/audio/http-recording.ts`) reads the same ranges of an exported catalog's `.wem` file with HTTP range requests, in `src/workers/wem-worker.ts`.
- **Sources (`src/audio/recording-source.ts`):** The page asks for pieces through one reader, set per mode: the desktop app's `/data/` route (`audio-service.ts`, four worker threads), the web player's archive worker (one), or an exported catalog's pool of up to four `wem-worker.ts` workers (`src/audio/wem-source.ts`). A recording that cannot be cut (standalone Ogg, PCM, or an older catalog's FLAC files) arrives whole and plays as a single piece.
- **Store (`src/audio/recordings.ts`):** `Recordings` keeps decoded pieces only while a named claim covers them. `claim(owner, wants, rank)` replaces that owner's previous claim; uncovered pieces are dropped and their requests aborted at once. Pieces decode in rank order, each claim's layers advancing together. The store has no size limit and no cache beyond the claims.
- **Claims:** The Library claims the selected track (`library`): its opening 250 ms after selection (`CUE_DELAY` in `src/state/playback.ts`), the whole track on Play. Music Logic claims in the order audio is needed (`src/audio/engine-ranks.ts`), so a slow source of any kind gets the urgent pieces first: the next twenty seconds of its voices (`playing`), alternate sub-tracks of active switch tracks (`standby`), the audition openings pointed at in **Where next** (`hover`), the predicted next track's opening (`next`), then the remainder of what plays (`rest`). Offline renders claim whole tracks under their own name and release them when done.
- **Playback (`engine.ts`):** `Player.schedule` gives each clip one audio node per piece, created up to eight seconds before it sounds and placed on exact frames of a 48 kHz context. A piece that arrives after its moment joins part-way in.

### Desktop security boundaries

- Renderers run with `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`, talking only through `desktop/preload.cjs` IPC handlers verified against `scmusic://player/`.
- Electron fuses disable `runAsNode`, `NODE_OPTIONS`, and CLI inspect arguments (`package.json` `build.electronFuses`).
- External navigation, new windows, and browser permissions are denied; strict `Content-Security-Policy` headers constrain script and worker execution.

## Packaging and releases

Build portable desktop packages locally with `electron-builder`:

```sh
npm run release:windows   # Windows x64 portable executable
npm run release:linux     # Linux x86-64 AppImage
```

Both scripts build the renderer into `renderer/` first (`npm run build:renderer`). Packages bundle Electron, `desktop/`, `extractor/`, the renderer build, the three front-end modules the main process loads (`test/unit/browser/build-renderer.test.js` checks that list against what it loads), and the installed decoder, `.extract-tools/vgm-wasm-<version>/` (see `DECODER_VERSION` in `extractor/decoder.ts`). The renderer build is not under `dist/` because electron-builder writes there and leaves that folder out of what it packs.

### Automated desktop release workflow

Triggered manually via `.github/workflows/release.yml` (`workflow_dispatch`):

1. Bump `version` in `package.json` (verified against existing `v<version>` tags).
2. Run **Release desktop player** in GitHub Actions.
3. The workflow runs `npm ci`, `npm run typecheck`, and `npm test` on `windows-latest` and `ubuntu-latest`, builds the Linux AppImage, builds Windows in two passes (signing `dist/win-unpacked/Star Citizen Music Player.exe`, wrapping the portable `.exe`, and signing the portable `.exe` on `main` via Azure Artifact Signing), and, on `main`, publishes both to a `v<version>` GitHub Release. A run from another branch only uploads the unsigned builds as run artifacts.

### Static web deployment

Cloudflare Pages builds and publishes the site from `main`, running `npm run build` and serving the `dist/web` output directory. `wrangler.jsonc` sets `pages_build_output_dir` to match. There is no manual deploy step: each push to `main` publishes.

To check a build locally, run `npm run build` to populate `dist/web`, then `npx wrangler@4 pages dev dist/web` to preview it. Pages applies `browser/pages-headers`, copied to `dist/web/_headers` by the build, for its caching and security headers (`Cache-Control`, `X-Content-Type-Options`, `Referrer-Policy`, and `Content-Security-Policy`).

## Third-party components and attributions

Generated catalogs, recordings, game archives, and downloaded tool binaries remain local and untracked.

- Wwise v154 parsing builds on format documentation from [wwiser](https://github.com/bnnm/wwiser), including its layouts of the effect plug-ins' parameter blocks. A parameter curve's and a state's property is numbered like an object's own (0 Volume, 1 Pitch, 2 LPF, 3 HPF), not by the curve-parameter numbering of older banks; `extractor/bank-blocks.ts` says how the game's banks show it. wwiser reads version 154 the same way since [wwiser issue 72](https://github.com/bnnm/wwiser/issues/72), and a wwiser from before that fix prints Pitch for LPF and LPF for HPF. On an effect object a curve's parameter is the plug-in's own; which is which is inferred (`src/audio/engine-effects.ts`).
- Audio decoding uses the [vgmstream WebAssembly decoder](https://github.com/vgmstream/vgmstream/releases), at the release `DECODER_VERSION` in `extractor/decoder.ts` pins.
- MP3, Ogg Vorbis, and Ogg Opus exports run locally via `@ffmpeg/core` WebAssembly.

Star Citizen Music Player is an unofficial project. Star Citizen and its music belong to their respective owners.
