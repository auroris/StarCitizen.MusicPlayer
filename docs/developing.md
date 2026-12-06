# Developing and releasing

Architecture overview, local development workflow, test suite, and desktop release packaging for Star Citizen Music Player.

## Local development

Install Node.js 22.15 or newer, then install dependencies and launch the Electron desktop player:

```sh
npm ci
npm run desktop
```

`npm ci` installs dependencies and runs `postinstall` (`node extractor/run.js --setup`), which downloads and verifies the `vgmstream` r2168 WebAssembly decoder.

### Run tests

```sh
npm test
```

The Node test suite (`node --test`) exercises the indexer, Wwise bank parser, cue graph builder, audio conversion, desktop install and audio services, mixer state, Wwise curves and sync points, the Music Logic emulator, audio host and session, Library views, and window-state persistence. All tests use lightweight fixtures and run without a Star Citizen installation.

## Architecture and source map

The desktop app and the browser server share the entire front-end (`public/`) and archive/Wwise parsing pipeline (`extractor/`):

```mermaid
flowchart LR
    P4K["Data.p4k"] --> EXT["extractor/ (archive, bank, cue-graph, catalog)"]
    EXT --> WK["desktop/index-worker.js + install-service.cjs"]
    EXT --> CLI["extractor/run.js (CLI export)"]
    WK --> MAIN["desktop/main.cjs (scmusic://player)"]
    P4K --> AUD["desktop/audio-service.cjs (on-demand decode)"]
    AUD --> MAIN
    CLI --> SRV["server.js (http://127.0.0.1:4173)"]
    MAIN --> UI["public/ (Library, Mixer, Music Logic)"]
    SRV --> UI
```

| Area | Entry files and responsibilities |
| --- | --- |
| **Indexing a game install** | `extractor/catalog.js` coordinates archive discovery (`discovery.js`, `archive.js`), soundbank parsing (`soundbanks.js`, `bank.js`, `bank-enums.json`), XML bindings (`xml.js`), cue assembly, and recording lookup (`recordings.js`). Both the CLI and Electron worker run it. |
| **Cue graph, branches & layers** | `extractor/cue-graph.js` merges trigger bindings and per-bank parse results in archive path order so duplicate IDs resolve deterministically. |
| **CLI export & audio conversion** | `extractor/run.js` parses CLI flags and coordinates staged writes (`staged-output.js`). `extractor/export.js` drives DataCore (`datacore.js`), diff, and media export; `artifacts.js` writes recovered sources; `wem-decoder.js`, `decoder.js`, `flac-encoder.js`, `audio.js`, and `audio-worker.js` handle decoding and encoding. |
| **Desktop shell & IPC** | `desktop/main.cjs` registers the `scmusic://player` protocol, enforces single-instance locking, strict CSP, denied permissions/navigation, and window-state persistence (`window-state.cjs`). `desktop/preload.cjs` exposes the narrow `desktopMusic` IPC bridge. |
| **Desktop installs & on-demand audio** | `desktop/install.cjs` identifies `Data.p4k` and `build_manifest.id` with a ZIP64 central-directory hash. `desktop/install-service.cjs`, `desktop/index-worker.js`, and `desktop/entry-digest.cjs` manage worker indexing and recording-offset verification. `desktop/audio-service.cjs` serves HTTP byte ranges and owns the decoded PCM cache. |
| **Local HTTP server** | `server.js` serves `public/`, `SC_MUSIC_CATALOG`, and `@ffmpeg/core` with byte-range streaming and strict CSP headers. |
| **Library list & naming** | `public/library.js` converts events and the cue graph into Library entries, skips silent logic filler, and names switch-driven cues from their switch path. `public/library-view.js` renders the searchable sidebar and diff badges. |
| **Game-driven Wwise mixing** | `public/wwise.js` evaluates curve shapes, state and parameter gain, sync points, and fades. `public/engine.js` drives Web Audio playback and metering. `public/game-sync-view.js` renders the **Game state** panel. |
| **Music Logic mode** | Built in layers, each usable without the ones above it. `public/music-logic.js` is the pure Wwise music model: event effects, switch resolution, playlists, segment cues, and transition rule lookup. `public/music-engine.js` (`MusicEngine`, with `music-engine-catalog.js` and `music-engine-timeline.js`) is a deterministic, audio-free emulator of the Wwise interactive-music runtime: lanes, playlists, transitions, stingers, event cues, and silent logic controllers in integer samples, with `preview()` for what would happen next and `MusicTimeline` (seed, command log, snapshots) for seeking anywhere. `public/music-host.js` (`MusicHost`) renders the engine's voice records through the Web Audio `Player` in `public/engine.js`, decodes ahead within a memory allowance, and mixes log downloads offline. `public/music-session.js` (`MusicSession`) is the listener's layer: its state, Game Input changes, picks and the log (deriving, seeking, branching). Around it: `music-session-schedule.js` (changes the session makes itself at a known time: picks and inputs held back, start settings kept, and the searches that time them), `music-session-start.js` (start-up planning and Library handoffs), `music-session-transport.js` (start, play/pause, stop, reset, seek), `music-session-playback.js` (the clock, the run loop with Continue/Hold/Finish, and what the host is told), `music-session-view.js` (the snapshot the view renders: entries, options and where each is heard, the seek bar, predictions), `music-session-audition.js` (hearing where a way on leads without touching the log), `music-session-record.js` (entries, history and options derived from the engine), `music-session-voices.js` (voice records per playback epoch), `music-session-points.js` (decision points), `music-session-undo.js` (undo and redo), `music-session-log.js` (saved logs) and `music-session-sync.js` (game-sync helpers). `public/music-advisor.js` holds the listener and Star Citizen heuristics: group and value names, conditions, next-track options, implied and initial game state, logic controllers, and start events. `public/live-view.js` renders the screen and `public/live-options.js` its floating **Where next** window; `public/live-autosave.js` keeps the session across reloads. `test/music-engine.test.js`, `test/music-host.test.js`, and the `test/music-session*.test.js` files test each layer with fakes; `test/music-session-host.test.js` runs the session over the real host. |
| **Mixer, versions & downloads** | `public/mix-state.js` manages faders, takes, mute, solo, and mix repair. `public/mixer-view.js`, `public/variation-view.js`, `public/variation-state.js`, `public/other-cues.js`, `public/parts-view.js`, `public/transport-view.js`, and `public/transport.js` render controls and forward actions to `public/app.js`. `public/variations.js` persists saved mixes; `public/downloads.js`, `public/wav.js`, and `public/encode-worker.js` export WAV, MP3, Vorbis, and Opus. |
| **Version manager & snapshots** | `public/desktop-catalog.js`, `public/version-store.js`, `public/version-manager-view.js`, and `public/index-snapshot.js` manage saved builds, IndexedDB storage, snapshot import/export, and Library diffs. |

### Desktop security boundaries

Electron builds lock down the renderer and runtime:

- Renderer processes run with `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false`, communicating only through `desktop/preload.cjs` IPC handlers verified against `scmusic://player/`.
- Electron fuses disable `runAsNode`, `NODE_OPTIONS`, and CLI inspect arguments (`package.json` `build.electronFuses`).
- Navigation outside `scmusic://player/`, new windows, and browser permission requests are denied; strict `Content-Security-Policy` headers restrict script and worker execution.

## Packaging and releases

Build portable desktop packages locally with `electron-builder`:

```sh
# Windows x64 portable executable
npm run release:windows

# Linux x86-64 AppImage
npm run release:linux
```

Both packages bundle Electron, `desktop/`, `public/`, `extractor/`, and `.extract-tools/vgm-wasm-r2168/`.

### Automated release workflow

Releases are triggered manually via `.github/workflows/release.yml` (`workflow_dispatch`):

1. Update `version` in `package.json` (the workflow verifies that tag `v<version>` does not already exist).
2. Run the **Release desktop player** workflow from GitHub Actions.
3. The workflow runs `npm ci` and `npm test` on both `windows-latest` and `ubuntu-latest`, builds the Linux AppImage, and packages Windows in two passes (signing `dist/win-unpacked/Star Citizen Music Player.exe`, wrapping it as the portable executable, and signing the portable `.exe` when running on `main` via Azure Artifact Signing).
4. Both artifacts are published to a new GitHub Release tagged `v<version>`.

## Third-party components and attributions

Generated catalogs, recordings, game archives, and downloaded tool binaries remain local and untracked.

- The JavaScript Wwise v154 reader builds on format documentation from [wwiser](https://github.com/bnnm/wwiser).
- Audio decoding runs the [vgmstream r2168 WebAssembly decoder](https://github.com/vgmstream/vgmstream/releases/tag/r2168).
- Browser and desktop audio exports encode MP3, Ogg Vorbis, and Ogg Opus locally with `@ffmpeg/core` WebAssembly.

Star Citizen Music Player is an unofficial project. Star Citizen and its music belong to their respective owners.
