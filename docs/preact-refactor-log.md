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

- **Firefox was not run while writing the flows**: the cloud machine has only Chromium. CI runs both; a Firefox-only failure shows there first. The first CI run found that Firefox fails a `goto` that waits for the page's load event (it reports the page's early history change as a second navigation); the flows now open the page without waiting for load.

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
