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

## Phase 4: first islands

- Preact 11.3.0 and `@preact/signals` 2.11.4 (development dependencies, pinned exactly; the one `@preact/signals-core` 1.14.5 is shared). JSX is compiled by esbuild in the renderer build (`tsconfigRaw` in `browser/build-renderer.ts`) and checked by `tsc`. `preact/compat` is not used: it changes how every element is made; `ui/memo.ts` is the one thing taken from it.
- **Component pages** (`test/browser/component-page.js`): a spec in a component's folder mounts its `*.page.tsx` fixture on a bare page (bundled with esbuild with the tokens, base and shared control styles, and set into the page); `ui/testing/page.tsx` gives the fixture a frame clock and a call recorder. Playwright runs `src/ui/**/*.spec.ts` in Chromium and Firefox beside the flows.
- **CSS beside components.** A component's rules move into its folder and `styles/index.css` imports them right after the region file they came from, so the one `style.css` keeps their place in the cascade. `useFrame` (`ui/use-frame.ts`) gives components the frame clock: per-frame values are written to the component's own element.
- **The five controls** are components under `ui/primitives`: `LevelMeter`, `Segmented`, `SeekBar`, `GainFader` (`useGainFader` gives the slider and readout apart, as the mixer strip places them), `ParameterSlider`. Each has its arithmetic in `model.ts` with a Node test, and a spec on a component page (drags, snapping, a rail that moves under a drag, keys). The old imperative factories stay for the views not yet converted, now built on the same models; `ui-controls.test.js` stays until the last of them goes (decided by the planning thread).
- **The header** is an island mounted by each entry before the app starts: `ui/entry.ts` (desktop app, local server) and `browser/start.ts` (web player) build the state, mount the header, and start the app with `start(state)` instead of a side-effect import. Host code writes the status store and a small shell store (`state/shell.ts`: Manage versions offered and busy, Music Logic shown and its switch) instead of the header's nodes; `ui.ts`'s `status()` forwards to the store while old callers remain. Components: `Header`, `Brand`, `ViewSwitch`, `BuildLabel` (a button through a prop where versions can be managed), `StatusLine`, `ManageVersionsButton`.
- **The track list** (`library/TrackList`): `Filters` (`ComparisonBar`, `SearchRow`, `RegionSelect`, `Count`), `TrackRow` with its model, `NoMatches`, and the `Badge` primitive. The comparison's label and the added-only reset are the browse store's (`compare()`); showing the selected row is asked of the list (`browse.showSelected`) and done once it is drawn. Measured on 3,000 made-up cues in Chromium: clearing the search took about 33 ms in the old list and about 55 ms with rows unmounted and rebuilt, so filtered-out rows are hidden, not removed (about 25 to 35 ms). The real catalog has not been measured; the spec's bound catches a list that rebuilds its rows.
- **Manage versions** (`versions/VersionManager`): `Head`, `VersionList`, `VersionRow` (`Pill`, `RowActions`), `CompareBar`, `EmptyLibrary`, `Footer`, rendering the whole dialog from its store, which moved to `state/version-manager.ts` with `news`, `isOpen` and `busy` signals. `version-dialog.ts` keeps the actions. The version list's ordering and wording moved to `catalog/version-list.ts`.
- **The export dialog** (`versions/ExportDialog`: `FormatSelect`, `ExportStatus`) over an export store (`state/exporter.ts`), which took the dialog's logic from `export/downloads.ts` with its tests.
- Fake-DOM tests retired with their views: `library-view.test.js`, `version-manager-view.test.js`; the export dialog's tests now read the store. Each assertion went to a model or store test in Node, or a component page.

Departures from the plan, with reasons:

- **Markup:** `index.html` keeps empty boxes for the islands (`<header>`, `#track-list`, `#version-manager-root`, `#export-root`); the header shows nothing until the script runs. `#track-list` lays out as nothing (`display: contents`) so the sidebar's column layout is unchanged. The ids the stylesheet and the smoke test select on are kept (`#build`, `#status`, `#mode-live`, `#results`, `#search`, `#export-dialog`); `#export-name`, `#export-status`, `#export-save`, `#version-list` and the dialog's button ids are gone, unused now.
- **Track rows filtered out are hidden, not removed** (above): a deliberate trade of memory for speed, as the old list kept them too.
- **Saving the original file disables the format list too** while it reads the recording (the store has one `busy`); before, only the Save button was disabled.
- **The library, playback, live and export stores are still built outside `createAppState`**, for the reason given in phase 3; the export store would bring the audio engine into the state module's tests.
- **One keydown listener (plan 6.6) moves to phase 6.** Music Logic's keys live inside its old view's closure (the snapshot, the Where next window, the armed history row) and their fake-DOM tests dispatch on the document; both go when that view is converted, and the listener is merged then rather than rewriting tests about to be deleted. The Library's listener already reads the stores.
- **The flows' `openPlayer` waits up to 30 s for the track list's first row**, as it already did for the view switch: the header now exists from the start, so the Library radio is checked before the archive is indexed, and the wait for the list became the one that waits for indexing (Firefox in CI took longer than the old 10 s once).
- **The gain fader keeps the known bug** found in phase 0 (a base below −96 dB off the 0.5 dB grid puts 0 dB off the steps), in both the factory and the component, with its `todo` tests: fixing it is a behaviour change for its own commit.

## Phase 5: Library detail

- **The Versions pane** (`library/VersionsPane`) is an island in `#versions-pane`: `PaneHead` (on the new `Tabs` primitive, which replaces `tabList`), `CueTab` (`CueFilters`, `VersionRow`), `SharedTab`, and `PaneSearch` and `MetaStrip`, which both tabs use. `VersionsPane` draws what it is given; `LibraryVersionsPane` connects it to the selection and the panes store. Its filter, search and open groups are the library store's, changed by actions (`setVarFilter`, `resetVarFilter`, `setSharedQuery`, `setSharedExpanded`) that move `paneNews`, so an edit in the pane does not redraw the detail panel. One `variationDescriber` in `app.ts` describes the cue for the panel and the pane. The workspace's `versions-open` class and the pane's `inert` follow the stores from an effect in `app.ts`.
- The pane's rules left `variations.css` for the component folders; `.seg-group`, `.seg-btn` and `.bar-sep`, shared by `Segmented`, `Tabs` and the version bar, are in `primitives/segments.css`, still after the pane's rules (`.vp-tabs` relies on that order).
- Fake-DOM tests retired: the pane's in `variation-model.test.js`, `tabList`'s in `ui-controls.test.js`; their assertions are in the `VersionsPane` and `Tabs` specs.
- **The detail panel** (`library/LibraryDetail`) is an island in `#detail`: `Transport` (`TrackTitle`, `LoopReadout`, on the new `PlayButton` and `Kicker` primitives), `VersionBar` (`HistoryButtons`, `VersionPills`, `VersionTrigger`, `PaneButtons`), `GameState` (`Head`, `StateChoice`, `ParameterField`), `MixDesk` (`MixerStrip`: `TakeSelect`, `Meters`, `ReleaseButton`, `StripButtons`, `ClipLight`) and `Timeline` (`TimelineRow`: `Lane` with `Playhead`, `RowActions`). The desktop app's "No music library loaded" is the panel's too, on a new `EmptyState` primitive. Each folder has its CSS, cut from `transport.css`, `variations.css`, `game-state.css`, `mixer.css` and `timeline.css` (now gone) in their order; `.time` went to `SeekBar.css`, and `.kicker`, `.play-btn` and `.empty-state`, which Music Logic and the shell share, to primitives.
- **Mix and game state edits are the library store's actions** (`mix.level`, `release`, `mute`, `solo`, `take`; `applyGameSync`, `resetGameState`; `currentMix()`, which playback reads), each telling its news once (`batch`): `mixNews` for what the desk and timeline show (not each move of a fader), `syncNews` for the game state.
- **Nothing redraws the panel.** `view-state.ts` and `render()` are deleted; the panel keeps its nodes, so focus and scroll stay without restore code. `library/LibraryDetail/actions.ts` (was `detail.ts`) keeps seeking, export, selecting a version, and the Library's part of the pump; its frame part only answers whether anything moves (`moving()`), and the transport, playheads, meters, level readouts and parameter rails draw themselves through `useFrame`. The frame clock is made when the app starts and handed to the panel through `FrameContext`; an effect asks it for a frame on each store's news, and a fader or seek asks through `useWake()`.
- **Fixed:** the first change to a selection's mix no longer drops the focus (the `conventions.spec.js` flow that expected it to fail now passes).
- **Fixed:** Manage versions closed with Escape before its list was read again opened itself once the list came (phase 4's `openManager`); Firefox in CI caught it. The list read again now shows only in a dialog still open.
- Retired: `transport-view.ts`, `game-sync-view.ts`, `mixer-view.ts`, `parts-view.ts`, `variation-view.ts`, `view-state.ts`, the `gainFader` and `levelMeter` factories, and their fake-DOM tests (`transport-view`, `parts-view`, `view-state`, the strip, fader and meter tests in `ui-controls`, the game state's in `ui` and `live-view`). Their assertions are now in model tests (`Transport`, `GameState`, `MixDesk`, `Timeline`), the library store's tests, and specs for each part. `library-detail.test.js` became `library-detail-actions.test.js`.

Departures from the plan, with reasons:

- **The list keeps its scroll and focus by keeping its nodes**, not by restore code: a tab's body is keyed by cue and tab, so another cue or tab starts at the top, as before. A cue tab shown (pane opened, tab or cue changed) scrolls the version open into view; before, only the version bar's buttons did.
- **`.var-row`'s radio rules moved from `versions-pane.css` to `VersionRow.css`**, later in the cascade; no rule between them matches the same elements. Within each cut file the rules went to their components' files in their old order, except where one component's rules were split around another's (the transport's, the strip's, the timeline row's); none of those match the same elements.
- **A components' props decide whether it draws again** (`@preact/signals` skips a component whose props are unchanged), so the panel's parts each read the news they follow rather than relying on the panel's redraw.
- **The game state's options keep the starting state.** A state the segment's layers have no setting for was offered only while set; the old view kept it in the list until the panel was redrawn, by accident. It is now offered while it is set or is where the segment starts, so it can be picked again after another.
- **Reset in the game state starts from where the game plays the segment** (as before); the panel's actions give that (`startingState()`).
- **The fader's known bug stays**; its `todo` test moved from the factory's tests to the fader's model test.

## Phase 6: Music Logic

- **The session's snapshot is split** (`music-logic/session/view.ts`): `structure(s)` is what changes only when something happens (entries, options, history lines, phase, what can be undone), equal as JSON from one pump pass to the next while nothing happens; `moving(s, parameterIds)` is what the clock moves (positions by entry id, the whole log's, the levels as heard). `snapshot(s)` merges them for the logs, the tests and `window.scMusic`. A Node test (`music-session-structure.test.js`) holds the structure still while time passes, and checks it changes when an entry ends and when a held change lands.
- **The live store publishes the structure part by part** (`state/live-structure.ts`): a signal per top-level field, the entries' ids, and a signal per entry by id; `sync()` writes only the parts that differ, in one batch. It is called after every action (`act()`, through the store's news) and after every pump pass in which the session ran. The store also holds "Where next" (open, pinned, timing, remembered), the option and the history line pointed at, and the families of history lines shown (moved to `state/live-families.ts`).
- **`useHeldList(items, keyOf, { sigOf, linger })`** (`ui/held-list/`) ports `dom.ts`'s `keyed()`/`held()` and `watchUse`: while the pointer is over the box or pressed in it, one of its selects is open, or a key was pressed in it within `linger` ms, rows keep their places, new ones go last and those that went stay, `gone`; a changed signature makes a row afresh only once the hold ends. It has a Node test of the row model and five browser tests on its own page, written before the view was converted.
- **Music Logic is an island in `#live`** (`live/MusicLogic`): `TopBar` (with `TopGhost`), `Setup` (`Condition`, `Parameter`), `Log` (`LogHead`, `EntryCard`: `EntryHead`, `EntrySeek` with `Ticks`, `QuickOptions`, `Picked`, `History` with `HistoryLine` and `RemoveX`), `Ghost`, `Announce` and `WhereNext` (`OptionRow`). Each card reads its own entry's signal, so only the cards whose entry changed are drawn again; seek bars and parameter rails read `moving()` on each frame (worked out once a frame). The old view redrew everything from a whole snapshot every 80 ms.
- **One keydown listener** (`ui/shortcuts.ts`), installed by `start(state)`, finds once whether a dialog is open and whether the focus is typing, and gives the key to Music Logic (`live/keys.ts`) while it is shown, else to the Library.
- **Removing history lines** is `live/removal.ts`, by line key, with Node tests; `RemoveX` draws its ×.
- The CSS left `styles/music-logic.css` for the component folders, imported where it was, in order of each file's first rule; all 152 rule blocks are unchanged (checked by comparing the blocks). The container, the narrow layout and the rules shared with the rest of the page stay in `music-logic.css`, after the components'.
- **Fixed:** `Segmented` named its radio groups with `useId()`, which repeats across islands (each is a render root): Music Logic's "Changes apply" joined the header's view switch, and Begin unchecked both. Groups are now numbered by the module.
- Retired: `live/view.ts`, `options.ts`, `history-lines.ts`, `dom.ts`, and the `seekBar`, `parameterSlider` and `segmented` factories, with their fake-DOM tests (`live-view`, `live-keys`, `live-options-window`, `ui-controls`). The pure tests moved to `live-view-model.test.js`, `live-removal.test.js` and the component models' tests; the DOM ones to `MusicLogic.spec.ts` (a component page over a live store with a fixture session) and `HeldList.spec.ts`. `live-setup.test.js` keeps its tests through an injected `view`.

Departures from the plan, with reasons:

- **The removal waiting for its second click is held by `removal.ts`, made in `setup.ts`, not by a component**, because the page's one key listener gives Escape to it.
- **`MusicLogic` provides a `LiveContext`** (the store, the session's actions, `moving()`, the removals); the cards and the window read it rather than taking everything as props, since each reads its own entry's signal. Their leaves (`EntryHead`, `Ticks`, `QuickOptions`, `Picked`, `HistoryLine`, `RemoveX`, `OptionRow`, `Condition`, `Parameter`, `Ghost`) are presentational.
- **No revision counter or `onChange`** in the session: the structure is compared part by part instead (Fable's decision at the start of the phase).
- **A parameter's value readout** is the slider's sibling (the `ParameterSlider` primitive's layout); `Parameter.css` places it at the end of the name's row as before.
- **A Game Inputs select held while new options arrive** keeps its node but shows the new options; the old view kept the old ones until the hold ended.
- **"Where next" rows fade in** whenever they are made for an entry (keyed by entry and option), not only when the entry changes.

## Phase 7: Hosts and cleanup

- **The host is a capability object** (`Host` in `types/hosts.d.ts`), made by the entry and kept as `state.host`: `loadCatalog(state)`, and where the host has them `pieceReader`, `versions`, `pickArchive`, `songRoutes()` and `compressedEncoder`. A missing member means the host cannot; `kind` is for messages only. The three are `src/hosts/web.ts` (all of the old `browser/start.ts` but the entry), `desktop.ts` and `server.ts`. Nothing outside the entries and `src/hosts` asks which host it is on.
- **Two entries**: `browser/start.ts` (the web player) and `src/ui/entry.ts` (the desktop app where `window.desktopMusic` is there, else the local server and the exported-catalog site). Each builds the state and calls `start(state)`; neither mounts a component.
- **One App root** (`ui/App`): the header, the workspace (`shell/Workspace` with `SidebarDivider`; the track list once there is music; the desk behind `shell/CatalogGate`; the Versions pane), Music Logic (`#live`, from a signal `setup.ts` sets through `view(ui | null)`), and the dialogs (Manage versions from `shell.versionManager`, Export). `app.ts` renders it once into `#root`; `index.html` is the head and that root, which lays out as nothing (`display: contents`). `island()` and `shell/mount.ts` are gone.
- **`CatalogGate`** follows the catalog store's status and the host: `IndexCard` while an index is made (the store's new `indexing` and `indexStep`, written by the web and desktop hosts instead of the DOM), `ArchivePicker` while the web player waits for an archive (`needs-archive`, then `picked()`), `NoLibrary` (Manage versions, out of `LibraryDetail`) where no library loaded and versions can be managed, else the detail panel. Spec: `CatalogGate.spec.ts`.
- **The layout store** (`state/layout.ts`) holds the track list's folding and width, remembered in prefs; the clamp moved there with its table test. `Workspace` draws the classes, `inert` and `--sidebar-width` from it and from `versionsOpen` (a computed signal in `app.ts`).
- **Manage versions' types** (`ManagerActions`, `ManagerWording`, `VersionManagerProps`) moved to `state/version-manager.ts`, so the shell store can hold the dialog's props without `state/` importing `ui/`; `ui/versions/VersionManager/types.ts` re-exports them.
- Retired: `data-static-build`, `shell/sidebar.ts`, `shell/mount.ts`, `ui.ts`'s `$`, `el`, `button`, `setText`, `toggle` and status sink, and the fake DOM (`fake-dom.js`, `fake-dom.test.js`). `sidebar.test.js` became `state/layout.test.js` (store) and two flows in `conventions.spec.js` (the edge's arrow keys and kept width; Ctrl+B from the search box); `live-setup.test.js` runs without a DOM; the bubbling test in `library-shortcuts.test.js` is covered by the `conventions.spec.js` flows on Space, Enter, arrows, sliders, buttons and the search box.

Departures from the plan, with reasons:

- **The exported-catalog site is told by a build-time define, not a DOM marker.** `build-catalog.ts` builds the renderer entry, not the web one, so the server host learns it is the song site from `SONG_SITE` (an esbuild define, true only for `copySiteAssets`) and then offers song routes and the compressed encoder.
- **`desktop-catalog.ts` stays in `ui/shell`**, imported lazily by `hosts/desktop.ts`, and takes the status line's `say` instead of reaching for it.
- **`music-logic.css` hides `#live` or `#workspace` as children of `#root`**, not of `body`; the Music Logic component page puts its `#live` in a box of its own for that reason.
- **`NoLibrary` shows only where the Manage versions button works** (`shell.openVersions` set), so a failure before the dialog exists leaves the status line to say it.
