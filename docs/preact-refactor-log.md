# Preact refactor: what each phase did

The plan is `docs/preact-refactor-plan.md`. This file records, phase by phase, what was done, what differs from before and why, and what the work turned up. Everything lands on `ts-refactor`; Aleena merges it to `main`.

## Phase 0: browser tests and CI

- Playwright (`@playwright/test` 1.63.0) with the flows of plan section 8.3 in `test/browser/`, run in Chromium and Firefox by `npm run test:browser` (docs/developing.md, "Browser tests"). Screenshots and DOM snapshots were dropped at Aleena's request; the flows are the contract.
- A made-up archive richer than `make-archive.js --small` (`test/browser/fixture/archive.js`): a switch container over a state group, two playlists, three two-layer segments, a state-dependent layer and a game parameter, all with recordings that play. Music Logic, the mixer, versions and game state all have something to show.
- The web player and the local catalog server are both driven. The desktop app is not (see below).
- `.github/workflows/ci.yml`: typecheck, unit tests, build, browser tests, on push and pull request.

Found while writing the flows (recorded as `test.fail`, not fixed: fixing is a behaviour change for Aleena to decide):

- **The first change to a selection's mix drops the focus.** Pressing Space or Enter on a mixer button, or clicking it, the first time after selecting a track draws the panel anew and the focus falls to the page. Later changes keep it. (`conventions.spec.js`, "the focus stays on a mixer button through the first change of the mix".)

Behaviour pinned down that might surprise:

- Leaving Music Logic for the Library pauses Music Logic; showing Music Logic stops the Library's playback.
- Saving an export closes the export dialog.
- The game state set in the Library does not stay with a track when another is selected and the first selected again; the mute and solo do.

Not covered yet:

- **Electron flows.** The desktop app is not launched under Playwright: it needs Electron's binary and a display, and the plan leaves open whether CI can run it headless. The manual smoke test (`npm run smoke`) stays the desktop check.
- **Firefox was not run while writing the flows**: the cloud machine has only Chromium. CI runs both; a Firefox-only failure shows there first.
