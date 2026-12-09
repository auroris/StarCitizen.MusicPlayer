# Front-end refactor plan: Preact, a state model, split CSS, browser tests

Status: proposal, written 2026-12-09 against `ts-refactor` at `5a387c6`. Nothing here is implemented. Sections marked **Decision** need Aleena's answer; everything else is the design the implementing threads should follow, and any change to it goes back to the design thread first.

## 1. What is there now

Measured on `ts-refactor` (`5a387c6`):

- `public/` holds 97 TypeScript modules in one flat directory (plus five controls in `public/ui/`), about 19,600 lines, beside one `style.css` of 3,216 lines and a 190-line `index.html` whose ids the scripts reach for.
- Roughly 4,500 of those lines touch the DOM, in about twenty files. The rest (the Web Audio engine, the Wwise maths, the Music Logic engine, host and session, catalog and snapshot code) has no DOM in it and only needs to move.
- `app.ts` builds `playback`, `selection` and `detail` as three closures that each take the other two through getters and callbacks. `selection` and `playback` both report changes by calling `detail.render()`, which rebuilds the whole detail panel with `replaceChildren` and then restores scroll and focus from a capture (`view-state.ts`). Some state lives only in the DOM: the search text, the region, "Added only", and which track row is checked (`stepTrack` finds the next track by reading radio inputs and clicking one).
- One 80 ms `setInterval` (`app-loop.ts`) does two different jobs. It pumps the audio engine (`Player.tick()` feeds decoded pieces and ends voices, glides settle, takes switch, `MusicSession.tick()` runs the session), and it redraws playheads, meters, levels and the whole Music Logic view. It also discovers events by comparing before and after (`before && !voice` means "playback finished").
- Music Logic is in better shape: `MusicSession.snapshot()` produces a plain object, `live-view-model.ts` is pure, and `live-view.ts` patches nodes in place from each snapshot. Its hand-written keyed list (`live-dom.ts`) keeps rows still while the pointer is over them.
- Three hosts load the front end differently. The static web build bundles `browser/start.ts` with esbuild. `server.ts` and the Electron app serve `public/*.ts` one file at a time, stripping types on request with `node:module` `stripTypeScriptTypes` (`desktop/renderer-source.ts`). Electron's route allow-list (`APP_FILE` in `desktop/app-routes.ts`) only admits flat file names and `ui/<name>`. The packaged app ships `public/**/*` and production dependencies only; esbuild is a development dependency.
- Workers load by URL (`/wem-worker.js`, `./encode-worker.js`, the web build's `archive-worker.js` and `music-worker.js`), and `desktop/http-policy.ts` gives the two WebAssembly workers their own CSP by file name. The page CSP is `script-src 'self'; style-src 'self'`.
- 16 of the 149 test files run views against `test/helpers/fake-dom.js` (680 lines). There is no test run on push or pull request. The only real-browser check is the manual Electron smoke test, which needs a real indexed install.

Two facts shape everything below:

1. **Type stripping cannot read JSX.** `stripTypeScriptTypes` rejects it (checked on Node 24.22), and Node cannot import a `.tsx` file. JSX therefore means a transform step on the two hosts that have none today.
2. **The 80 ms loop is not only a redraw loop.** Audio feeding must stay on a timer. `requestAnimationFrame` stops in a hidden tab; the music must not.

## 2. Goals and limits

- Same application, same behaviour, same look. This is a restructuring. No redesign rides along, and the existing element ids and class names are kept so the stylesheet, the smoke test and the documentation screenshots stay valid.
- The UI conventions already decided stay as they are and become browser tests (section 7): selecting a track does not play it; Enter or a double-click plays from the start; Space is play/pause anywhere on the page; Up/Down step tracks and Left/Right step versions globally; a focused control keeps the keys it uses itself; switching tracks while playing starts the new one from 0:00.
- Every step leaves all three hosts working and is small enough to merge on its own.
- The engine, the Music Logic runtime and the extractor are out of scope except for being moved and, in two named places, given events instead of being polled.

## 3. Decided: JSX and one renderer build

**Aleena chose this on 2026-12-09: JSX (`.tsx`), with one esbuild renderer build that every host loads.**

- A shared `browser/build-renderer.ts` bundles the page entry, the workers and the stylesheet. The web build already does exactly this; the function is lifted out of `browser/build.js` and reused.
- `server.ts` and unpackaged Electron call it on start and rebuild on request through an esbuild context (incremental, tens of milliseconds), with source maps. Edit, reload, see the change, as today.
- The packaged desktop app ships a prebuilt `dist/renderer/` in place of `public/**/*`. `npm run desktop`, `release:windows` and `release:linux` build it first.
- `APP_FILE` becomes a closed list of the files the build emits. That is a tighter allow-list than today's pattern, and it no longer has to know the source tree's directories.
- Preact and signals are development dependencies, bundled. The packaged app gains no runtime dependency.
- `.tsx` files hold rendering only. Anything worth a unit test (state, view models, key handling) lives in plain `.ts`, which Node keeps running directly, so `npm test` needs no loader. Erasable-syntax TypeScript remains the rule for every `.ts` file.

Cost: the "serve the source file as it is" property of the desktop app and local server is gone, and `stripTypeScriptTypes` leaves the serving path (Node still uses type stripping for the server, the extractor and the tests).

**Rejected alternative: no build.** Components would be written with `h()` calls or `htm` templates in erasable `.ts`, Preact is vendored into the served tree, and an import map (which needs a CSP hash) resolves it. The toolchain does not change at all. The price is paid in every component afterwards: `h()` trees for views the size of Music Logic's are hard to read and review, and `htm` templates are not type-checked. The directory move would still force a rewrite of the Electron allow-list.

The build was chosen because the hosts already disagree about how the front end is loaded, and one build removes that disagreement instead of adding a third variant.

## 4. Directory structure

**Decision 2 (recommended):** code moves to `src/`; `public/` keeps only what is served as it is (`index.html`, `icons/`, `manifest.webmanifest`, `social-preview.png`). The alternative is the same tree under `public/`, which keeps a misleading name once nothing in it is served directly.

```
src/
  audio/                 engine.ts, engine-*.ts, wwise.ts, recordings.ts, recording-source.ts,
                         http-recording.ts, wem-pieces.ts, wem-source.ts, vgmstream.ts,
                         downmix.ts, wav.ts, transport.ts, pump.ts (new, section 5)
  music-logic/
    model.ts             (music-logic.ts)
    advisor.ts           (music-advisor.ts)
    engine/              music-engine.ts and music-engine-*.ts, defaults.json
    host/                music-host.ts, music-host-policy.ts
    session/             music-session.ts and the 19 music-session-*.ts
  catalog/               library.ts, library-resolve.ts, other-cues.ts, variation-model.ts,
                         value-names.ts, index-snapshot.ts, catalog-format.ts, version-store.ts,
                         app-catalog.ts, desktop-catalog.ts, desktop-startup.ts, index-progress.ts
  export/                downloads.ts, encode-args.ts, library-download.ts
  workers/               wem-worker.ts, encode-worker.ts
  state/                 the stores of section 5 (new)
  ui/
    app.tsx              mounts the islands; the only place that knows the page's containers
    shortcuts.ts         the one global key handler
    frame.ts             the frame clock and useFrame (section 5)
    shell/               header, view switch, status line, sidebar frame
    library/             track list, transport, version bar, versions pane, game state,
                         mixer, timeline
    live/                Music Logic: top bar, log, options, history, "Where next"
    versions/            Manage versions, the export dialog
    controls/            gain fader, level meter, parameter slider, seek bar, choices
    styles/              index.css, tokens.css, base.css (section 6)
```

Rules for the move:

- Files lose the prefix their directory now states: `music-session-undo.ts` becomes `music-logic/session/undo.ts`.
- Each area moves in its own commit that contains `git mv` and import-path edits and nothing else, so history follows the files and review is mechanical.
- Tests move to `test/unit/<area>/` in the same commits, and the script becomes `node --test "test/unit/**/*.test.js"`. Browser tests live in `test/browser/` (section 7).
- A component, its stylesheet and its view model sit together: `ui/library/mixer.tsx`, `mixer.css`, `mixer-model.ts`.
- Imports point one way: `ui` may import `state`; `state` may import `audio`, `music-logic`, `catalog`, `export`; none of those import `state` or `ui`. A small test walks the import graph and fails on a back-reference.
- `browser/`, `desktop/`, `extractor/` and `types/` stay where they are.

## 5. State model

### 5.1 Three layers

**Domain services** are what exists today without a DOM: `Player`, `MusicHost`, `MusicSession`, the catalog. They stay unaware of the UI.

**Stores** in `src/state/` are plain `.ts` modules built on `@preact/signals-core`. Each exports a factory that takes its dependencies as arguments, in the style the code already uses, so a Node test builds one with fakes. No store is a module-level singleton; `createAppState(host)` builds them all and `ui/app.tsx` passes the result down through one context.

**Components** read signals and call store actions. A component owns only what is truly local to it: whether a popover is open, a hover. It never owns a selection, a mix or a filter.

### 5.2 The stores

| Store | Holds (signals) | Derives (computed) | Actions |
| --- | --- | --- | --- |
| `catalog` | load status (`loading`, `needs-archive`, `empty`, `ready`, `error`), cues, events, media, nodes, segments, settings, baseline, `audioAvailable`, game version, comparison changes | region options | `load()`, `setComparison()` |
| `browse` | query, region, `addedOnly`, sidebar collapsed and width | `visibleCues` (today's `filterLibrary`) | setters, `reveal(cue)` |
| `library` | selected cue, choices, segment id, drafts per cue and segment, solos, game sync, history, versions filter, shared query, expanded shared groups | segment, draft, takes, `mix`, shared cues, implied state | `choose(cue, version, options)`, `setSegment`, `stepTrack(±1)`, `stepVersion(±1)`, mix edits, `applyGameSync`, `navigateHistory` |
| `playback` | phase (`idle`, `loading`, `playing`, `paused`, `looping`, `auditioning`), stored position, audition | `running`, `duration` | `play(at)`, `pause`, `stop`, `toggle`, `seek`, `loop`, `listen`, `cue`, `rest` |
| `live` | mode (Library or Music Logic), mounted or not, structural snapshot, restored notice | transport model, shown history lines | today's `liveViewHandlers`, through `act()` |
| `panes` | versions pane open and tab, timeline open | | `toggle`, `selectTab`, `close` |
| `status` | the status line's text | | `say(text)` |

How this removes the closure web:

- `solos` and the timeline's open flag leave the detail view and become state. `mix` is then `computed(draft, solos)`, and `playback` reads `library.mix` instead of calling `detail.currentMix()`.
- Nothing calls `render()`. `onChange`, `onRendered`, `onSegment` and `onSelectCue` disappear; the page links, the OS media session and the autosave become `effect()`s over the signals they care about.
- The search box, the region and the checked row stop being DOM state. `stepTrack` becomes arithmetic over `browse.visibleCues` and `library.selected`.
- The dependency order is fixed: `catalog`, then `browse` and `library`, then `playback`, then `live`. `library.choose` needs to know whether something is playing and to restart playback; it does that by calling the `playback` actions it was constructed with, and `playback` reads `library` signals lazily. No store holds a callback into a view.

### 5.3 Two clocks in place of the 80 ms loop

**The pump** (`src/audio/pump.ts`) is the engine half of today's loop and stays on `setInterval` at 80 ms: `Player.tick()`, glide settling, take switches during a glide, `MusicSession.tick()`. It belongs to the audio layer, runs whether or not the page is visible, and draws nothing. What it used to let the UI discover by comparison it now reports: `Player` gains an `onEnded(voice)` callback and the session an `onChange(revision)` callback, and the stores turn those into signal writes (`playback.phase`, `live.snapshot`). These two callbacks are the only edits to the engine and session in this plan.

**The frame clock** (`src/ui/frame.ts`) is one `requestAnimationFrame` loop that runs only while the page is visible and something moves (`playback.running`, a glide in progress, Music Logic sounding). Components subscribe with `useFrame(callback)` and write straight to a DOM ref: a playhead's `left`, a meter's height, a level readout, a seek bar's position. Nothing that changes every frame goes through a signal or a re-render. This is the same in-place patching the meters do now, with the cadence raised from 12 Hz to the display's rate and the cost dropped to zero when idle.

### 5.4 Music Logic

The session already publishes snapshots; the work is to stop redrawing everything from each one. The snapshot splits in two: a structural part (entries, options, history lines, phase, what can be undone), republished to `live.snapshot` only when the session reports a new revision, and a moving part (positions, levels) read inside `useFrame`. The pure functions of `live-view-model.ts` become the computeds and stay under their existing tests.

The "hold still while the listener is using it" behaviour of `live-dom.ts` (`keyed` with `held()`, `watchUse`) has no Preact equivalent and must be carried over as a hook, `useHeldList(items, keyOf)`, which freezes order and membership while the box is in use and marks departed rows `gone`. It is the most delicate port in the plan and gets its own browser tests before the view is converted.

### 5.5 Hosts

Host differences are spread through the page today (`window.desktopMusic` checks in four modules, the `data-static-build` attribute, `browser/start.ts` appending its own buttons into `#detail`). They gather into one `Host` object, built by `browser/start.ts`, the desktop entry or the local-server entry and handed to `createAppState`: how the catalog arrives, the piece reader, whether versions can be managed, whether page links are used, whether an archive must be picked. The web's archive picker and the desktop's empty state become components shown for `catalog.status`. This is the last phase; until then the existing entry code keeps working beside the islands.

### 5.6 Keyboard

One `keydown` listener on `window` (`ui/shortcuts.ts`) replaces the two installed today. `libraryKeyAction`, `focusKind` and `liveKeyAction` are already pure and tested and are kept as they are; only the code that gathered their inputs from closures changes to read signals.

## 6. CSS

- `style.css` is cut into files beside the components they style, plus `tokens.css` (the custom properties) and `base.css` (reset, typography, generic buttons and inputs). `ui/styles/index.css` imports them in today's source order and esbuild bundles them back into the one `style.css` the page links.
- **The cut is a pure move.** A check concatenates the parts in import order and compares the result with the old file byte for byte, and the screenshot tests of section 7 confirm it in a browser. Because order is preserved, the cascade cannot change.
- Class names stay global and keep their existing feature prefixes (`vm-`, `live-`, `var-`, `mix-`). No CSS modules and no CSS-in-JS: both would rename every class the smoke test and the screenshots depend on, and CSS-in-JS would need `style-src 'unsafe-inline'`.
- Cascade layers (`@layer base, controls, features`) and a tidy of the tokens are worth doing, but they change how rules win, so they come after the migration as their own reviewed step.
- Preact applies `style` props through the CSSOM, which `style-src 'self'` permits. The first island that sets a style confirms this in Electron.

## 7. Test strategy

### 7.1 What stays under `node --test`

Everything without a DOM: the extractor, the engine, the Music Logic runtime, and from now on the stores and view models. This is where the logic that `fake-dom` tests reach through a view should have been tested all along, and moving state out of views is what makes that possible. The suite stays fast and needs no browser.

### 7.2 Real browsers: Playwright

`@playwright/test`, in `test/browser/`, run with `npm run test:browser` against Chromium and Firefox. Two kinds of test:

- **Flows** drive a whole host. The web build is served from `dist/web` and given a made-up archive through the file input; `test/perf/make-archive.js --small` already writes a 10 MB `Data.p4k` whose two recordings really play, and `first-visit.js` already drives this path. The local server runs on a catalog exported from the same archive. Electron is launched by Playwright with a temporary profile pointing at the made-up install, the way `test/desktop-index.test.js` indexes one.
- **Component pages** mount one component with a fixture state on a bare page served by the test harness, for the cases a flow reaches poorly: a fader's drag, snap and reset; a seek bar's markers; the held list.

A richer fixture is needed for Music Logic and the mixer (several layers, a switch, state groups). `test/helpers/music-archive.js` and `bank-builder.js` build that structure, but their recordings are not decodable, so the first test phase extends the fixture with real decodable recordings taken from the `--small` generator. If that proves hard, the fallback is a synthetic piece reader installed through `setPieceReader` in the flow tests.

Audio is asserted, not heard: tests read `window.scMusic` (the inspection handle that already exists), the `AudioContext`'s state and time, and what the transport shows, with output muted.

### 7.3 Characterization first

Before any view is touched, the flows are written against the current UI:

- the conventions of section 2, one test each;
- selection, version stepping, the versions pane, history back and forward, search and region filtering;
- mixer edits (level, mute, solo, take, reset) and the game-state controls;
- Music Logic: begin, pause, seek, choose, undo and redo, remove a line, save and load a log;
- Manage versions and the export dialog;
- focus and scroll survive every one of the above;
- screenshots of about a dozen settled states.

These tests are the definition of "no behaviour change". Each later phase must pass them unmodified, apart from selectors a phase is documented to change.

### 7.4 Retiring the fake DOM

A `fake-dom` test file is deleted in the same commit that converts its view, and only after each of its assertions has been mapped to a store or view-model test, a browser test, or a written reason it no longer applies. `fake-dom.js` and `fake-dom.test.js` go when the last of the sixteen files does. No Preact component is ever run against the fake DOM.

### 7.5 CI and the smoke test

**Decision 3 (recommended):** a GitHub Actions workflow on push and pull request that runs `typecheck`, `npm test`, the build and the Playwright suite. It deploys nothing. Screenshot baselines are made and compared on the CI image only, since rendering differs between Windows and Linux; locally the screenshot assertions are skipped unless asked for.

The manual smoke test against a real install stays as the pre-release check. Keeping ids and class names keeps it working.

## 8. Migration order

Each phase is one branch, merged only with Aleena's OK, and leaves the three hosts working. One implementing thread works at a time; the moves in phase 2 would conflict with anything done in parallel.

| Phase | Work | Proof |
| --- | --- | --- |
| 0. Ground | Merge `ts-refactor` into `main` (Aleena). Add Playwright, the fixtures, the characterization flows and screenshots of 7.3, and CI. | The new suite passes on the current UI in both browsers. |
| 1. One renderer build | `build-renderer.ts`; the server and Electron load the bundle; the packaged app ships `dist/renderer`; closed `APP_FILE` list; worker CSP by emitted name. No source file moves, no UI change. | All suites; a packaged build launches; bundles for the web are unchanged apart from paths. |
| 2. Moves | `public/` to `src/` by area; tests to `test/unit/`; the CSS cut. Pure moves only. | Byte check on the CSS; all suites; screenshots identical. |
| 3. Stores under the old views | Add signals and the stores. The closure web in `app.ts` goes; the old imperative views are driven by `effect()`s instead of `onChange` callbacks. Split the loop into the pump and the frame clock; add `onEnded` and the session revision. No Preact components yet. | Store tests in Node; the characterization suite; a hidden-tab test that music keeps playing. |
| 4. First islands | Preact enters: header, view switch, status line, track list, Manage versions, export dialog, the five controls. | Their `fake-dom` tests replaced; suite and screenshots. |
| 5. Library detail | Transport, version bar, versions pane, game state, mixer, timeline. `view-state.ts` and the `render()` rebuild are deleted. | As above; focus and scroll tests pass with no restore code. |
| 6. Music Logic | `useHeldList` first, with its tests; then top bar, log, options, history, "Where next", setup options. | As above, plus the manual smoke test on a real install. |
| 7. Hosts and cleanup | The `Host` object; the web picker and desktop empty state as components; `index.html` reduced to the head and a root; delete `fake-dom`, `ui.ts`'s `$` and `el`, `live-dom.ts`. Update `docs/developing.md`. | All suites; a release build on both platforms. |

Phase 3 carries the most risk and the most value. It is deliberately done before any component exists, so that the new state model is proved against views known to be correct, and each later island is then a small, local replacement.

During phases 4 to 6 an island and an old view never share a container. An island is mounted with `render()` into the element the old code used to fill, and the old module is deleted in the same commit.

## 9. Risks

| Risk | Guard |
| --- | --- |
| Audio starves when the tab is hidden, because engine work drifted onto the frame clock. | The pump is a separate module in `audio/` with a rule that it never imports from `ui/`; a browser test hides the page and checks the audio clock and voices advance. |
| Race conditions change. `library-playback.ts` drops stale continuations with a run counter, and `choose` during a load relies on call order. | Keep the run counter inside the `playback` store unchanged in phase 3; port its tests first; add flows that switch tracks during loading. |
| The held list regresses and rows jump under the pointer in Music Logic. | `useHeldList` is built and tested on a component page before the view that uses it is converted. |
| The track list slows down. About 3,000 rows are kept as built nodes today and re-rendering them per keystroke through a virtual DOM costs more. | Memoized row components keyed by cue; measure in phase 4 on the real catalog; window the list if a keystroke costs more than a frame. |
| Re-render storms from one large snapshot signal. | The structural and moving split of 5.4; computeds per row; the smoke test's main-thread timing summary already flags anything over 16 ms. |
| Desktop packaging breaks: the wrong files shipped, a route missing from the closed list, a worker without its CSP. | Phase 1 changes only this and nothing else; a test asserts every emitted file is routable and every WebAssembly worker gets the worker CSP; a packaged build is launched before merging. |
| Deploy staleness. A push to `main` rebuilds scmusic.auroris.net and breaks open sessions. | Unchanged rule: nothing reaches `main` without Aleena's OK. Phases are merged whole, never piecemeal. |
| Preact 11 is current (11.3.0 on npm, with `@preact/signals` 2.11.4) and newer than most written guidance. | Implementers read the current Preact and signals documentation before phase 4 and pin exact versions. |
| Screenshot tests flake across machines. | Baselines only from CI; animations disabled; only settled states are captured. |
| Scope creep: fixing behaviour or restyling while converting. | The characterization suite must pass unmodified; anything else is a separate change, raised with Aleena. |
| Other branches conflict with the moves. | Phase 2 is done in one sitting with nothing else in flight, right after a merge to `main`. |

## 10. Open items for the implementing threads to verify

- Whether esbuild's incremental rebuild inside the Electron main process is fast enough on first request, or the desktop dev script should build before launch and watch.
- The decodable Music Logic fixture of 7.2.
- Where exactly `MusicSession` should bump its revision; `music-session-view.ts` builds the snapshot and is the place to look.
- Whether Electron under Playwright can run headless on the CI image, or the Electron flows stay a local and release-time check.
