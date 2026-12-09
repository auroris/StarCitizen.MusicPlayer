# Preact refactor: what each phase did

The plan is `docs/preact-refactor-plan.md`. This file records, phase by phase, what was done, what differs from before and why, and what the work turned up. Everything lands on `ts-refactor`; Aleena merges it to `main`.

## Phase 0: browser tests and CI

- Playwright (`@playwright/test` 1.63.0) with the flows of plan section 8.3 in `test/browser/`, run in Chromium and Firefox by `npm run test:browser` (docs/developing.md, "Browser tests"). Screenshots and DOM snapshots were dropped at Aleena's request; the flows are the contract.
- A made-up archive richer than `make-archive.js --small` (`test/browser/fixture/archive.js`): a switch container over a state group, two playlists, three two-layer segments, a state-dependent layer and a game parameter, all with recordings that play. Music Logic, the mixer, versions and game state all have something to show.
- The web player and the local catalog server are both driven. The desktop app is driven from phase 1 on.
- `.github/workflows/ci.yml`: typecheck, unit tests, build, browser tests, on push and pull request.

Found while writing the flows (recorded as `test.fail`, not fixed: fixing is a behaviour change for Aleena to decide):

- **The first change to a selection's mix drops the focus.** Pressing Space or Enter on a mixer button, or clicking it, the first time after selecting a track draws the panel anew and the focus falls to the page. Later changes keep it. (`conventions.spec.js`, "the focus stays on a mixer button through the first change of the mix".)

Behaviour pinned down that might surprise:

- Leaving Music Logic for the Library pauses Music Logic; showing Music Logic stops the Library's playback.
- Saving an export closes the export dialog.
- The game state set in the Library does not stay with a track when another is selected and the first selected again; the mute and solo do.

Not covered yet:

- **Firefox was not run while writing the flows**: the cloud machine has only Chromium. CI runs both; a Firefox-only failure shows there first. Getting Firefox green in CI took three findings: the test server's first port, 4190, is one Firefox refuses (ManageSieve, a Fetch "bad port"), so it showed its network error page at the same address, which Playwright reported as a navigation "interrupted by another navigation" (the servers are on 4280 and 4281 now); without an audio device Firefox's audio clock does not move, so CI starts PulseAudio, whose null sink is enough; and a click at the middle of a range input lands just short of it in Firefox, so the seek flow allows a second either way. Firefox runs in its own CI step that stops after ten failures, and a failed flow prints the page's console and where it was.

## Phase 1: one renderer build

- `browser/build-renderer.ts` holds the renderer build: the page as one ES module, its two workers as classic scripts, the static files copied. The web build takes its page options from it (its `player.js` is byte-identical to before), the catalog site's `copySiteAssets` its scripts, and `npm run build:renderer` writes the whole renderer for the packaged app.
- `desktop/renderer-files.ts` is the closed list of what the desktop app and the local server serve: `index.html`, `app.js`, `style.css`, the two workers, the manifest and four icons. Sources (`*.ts`, `ui/*`, `music-engine-defaults.json`) are no longer served; `desktop/renderer-source.ts` and per-request type stripping are gone.
- The local server and the desktop app run from a checkout build the renderer in memory with esbuild contexts, again on each load of `index.html`, with inline source maps. The packaged app serves the build it ships and loads no esbuild.
- The packaged app ships `renderer/**/*` and the three front-end modules its main process imports (`public/catalog-format.ts`, `vgmstream.ts`, `wem-pieces.ts`) in place of `public/**/*`. A unit test derives what the main process loads with esbuild and checks it against `build.files`.
- Desktop flows: `desktop.spec.js` launches the app on the made-up install, from source or packaged, over the DevTools protocol (Playwright's own Electron launcher needs the Node inspector, which the release fuses turn off). CI packs the Linux app and runs them on it, so "a packaged build launches" is checked on every push.

Departures from the plan, with reasons:

- **`renderer/`, not `dist/renderer/`.** electron-builder writes its output to `dist/` and leaves that folder out of the app it packs, so a build there would never ship.
- **The stylesheet is copied, not bundled, in this phase.** Bundling it through esbuild rewrites its text; it is a single file until phase 2 cuts it, and phase 1 was to change nothing the page receives. Phase 2 bundles it.
- **`npm run desktop` does not build first.** Run from a checkout, the app builds the renderer itself in memory; only the release scripts need the build on disk, and they make it.
- **Hosting the checkout's `public/` directly stopped working** (found in phase 2): `public/` holds no `app.js` since this phase. `docs/nginx.md` now serves `renderer/` after `npm run build:renderer`, with the decoder and encoder written into it.

## Phase 2: moves

- Code moved from `public/` to `src/` by area, one commit per area (audio, music-logic, catalog, export, workers, state, ui), each holding `git mv` and import-path edits only; files lost the prefix their folder now states (`music-session-undo.ts` is `music-logic/session/undo.ts`). Tests moved with them to `test/unit/<area>/`, and the rest by host (`extractor`, `desktop`, `browser`, `server`). `npm test` runs `test/unit/**/*.test.js` and `src/ui/**/*.test.ts`; the counts are unchanged (1427 pass, 2 known-bug todos).
- `public/` keeps only what is served as it is: `index.html`, `icons/`, `manifest.webmanifest`, `social-preview.png`.
- Under `src/ui/`, everything is still flat unconverted code: `shell/`, `library/`, `live/`, `versions/`, `primitives/`, with `app.ts` and `app-loop.ts` at the top.
- `style.css` is cut into 16 files under `src/ui/styles/` at its section comments; concatenated in `index.css`'s import order they are the old file byte for byte (checked when cut). The renderer build and the web build bundle `index.css` into the one `style.css`. Normalized for whitespace and comments, the bundle differs from the old file only in quoting (`[type="radio"]` to `[type=radio]`, `url("…")` to `url(…)`) and one escape (`"→"` as `"\2192"`).
- `test/unit/import-direction.test.js` fails if a domain area imports `state/` or `ui/`, or `state/` imports `ui/`.
- Behaviour flows: Chromium and the desktop app from source pass unchanged.

Departures from the plan, with reasons (both decided by the planning thread, plan section 4):

- **`app-catalog`, `desktop-catalog` and `desktop-startup` are in `src/ui/shell/`, not `catalog/`.** They open the version dialogs and read the desktop bridge, which the direction rule forbids a domain area; phase 7's host object takes them.
- **`mix-state` and `variation-state` are in `src/catalog/`, not `state/`.** They are pure functions the catalog itself uses (`library-resolve`, `other-cues`); phase 3 builds the library store on them.

Other changes on the way:

- `RENDERER_SCRIPTS` is `RENDERER_BUNDLES`, since it now holds the stylesheet as well as the scripts. The server test's made-up app writes its sources where that list says, so it follows moves.
- `.gitignore`'s `catalog/` (the exported catalog) is anchored to the top: unanchored, it also hid new files under `src/catalog/` and `test/unit/catalog/`.
- The archive picker's background picture (`icons/made-by-the-community.png`, which the stylesheet names) joins the renderer's static files. Phase 1's closed list had left it out, so the local server, which served all of `public/` before, stopped serving it.

## Phase 3: stores under the old views

- `@preact/signals-core` (a development dependency: it is bundled into the renderer). `src/state/app-state.ts` builds the stores that need nothing from the page: `status`, `panes`, `catalog`, `browse`. The `library` and `playback` stores (formerly `ui/library/selection.ts` and `playback.ts`) are built in `app.ts` with the player and lookups they need, and the `live` store (formerly `ui/live/controller.ts`) inside the Music Logic setup, which owns the session it reads.
- No store calls back into a view. The callbacks `onChange`, `onSegment`, `onSelectCue`, `onRendered`, `refresh`, `showMode`, `mount` and `setLive` are gone; stores publish signals (`news` where the old views must redraw, the selected cue, each segment opened, the mode shown) and the views follow with `effect()`s: the detail panel (`detail.mount()`), the track list and its check, the page address, the OS media controls, the header's version, the location list, the desktop empty state, the view switch and the Music Logic view.
- The browse store owns the search text, location group and added-only, and computes the list shown; Up and Down step through that list instead of the page's radio buttons. `filterLibrary` and the location helpers moved to `catalog/library-filter.ts`, and the name cleaning they need to `catalog/display-name.ts` (a store may not import the views).
- The layer solos moved from the detail view into the library store, and the timeline's open flag into the panes store.
- The 80 ms loop is split. The pump (`src/audio/pump.ts`, still `setInterval` at 80 ms) feeds the player, settles glides, switches takes and moves the Music Logic session on, shown or hidden. The frame clock (`src/ui/frame.ts`, one `requestAnimationFrame` loop) runs only while the page is shown and something moves, and draws the transport, playheads, level readouts, meters and parameter rails. `Player.onEnded` reports the end of the segment playing; the playback store no longer compares before and after each tick.
- New flow: music keeps playing while the page is hidden (document.hidden set and animation frames withheld). The made-up archive's recordings are PCM and arrive whole, so this flow cannot catch an engine that stops feeding pieces while hidden; the real-archive smoke test covers that.

Departures from the plan, with reasons:

- **Music Logic's session revision, `onChange` and the structural/moving snapshot split move to phase 6** (decided by the planning thread). Until then its old view keeps drawing the whole snapshot at the pump's 80 ms pace: the frame clock draws it once per pass of the pump, not on every frame, since a snapshot is too costly to build at the display's rate.
- **The live store is built inside the Music Logic setup, and the library and playback stores in `app.ts`, not in `createAppState`.** They need the player, the session and lookups that exist only once the catalog is loaded; phase 7's host object is where `createAppState` gets them.
- **Mix edits still change the draft in place and the detail view redraws itself** after a take change or a reset. Making every mix edit a store action that the panel follows belongs with the mixer components (phase 5); a mix level drag must not redraw the panel.
- **The two keydown listeners stay** (Library and Music Logic); they already read the stores through their getters. One listener (`ui/shortcuts.ts`, plan 6.6) comes with the first islands.
