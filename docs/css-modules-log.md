# CSS Modules migration log

## Phase 0 · Groundwork

Both page entries reach the global stylesheet through the first import in `src/ui/app.ts`. esbuild emits CSS beside the page script. The desktop, local server, static web and exported catalog hosts expose that output as `/style.css`. The component fixture bundler uses the same nesting and missing-import settings as the page build.

The convention test checks ownership and selector usage as components acquire modules. The manual style comparison tool captures component fixtures and player states in Chromium. Its commands are in [Developing and releasing](developing.md#styles).

The minified `renderer/style.css` and `dist/web/style.css` each matched their fresh build at `c2c1b8e` byte for byte (42,096 bytes, SHA-256 `6ea1135b9e6aa9dbf4c02dde2aceeef18ba5cc8ebda4b395b31ef27e815b1660`). There was no visual change. A compiler probe verified scoped class names, flattened nesting and a build error for a missing class.

Unit tests and type checking passed. All 296 browser cases passed across the full run and the five-case rerun. One fixture correction was needed. The checkout includes two real published indexes, so the single-version dialog case now supplies an empty published list. The manual comparison uses the same fixture and parks the pointer before capture to make hover styles repeatable.

## Phase 1 · Behavioural selectors

The component specs and desktop smoke harness now find controls by their accessible roles, labels, text and state. New accessible names identify previously ambiguous controls. Where a frame-clock value or timeline marker has no interactive role, a data attribute exposes its state. The existing stylesheet and styling classes are intact.

The full unit and type checks passed. All 296 browser cases passed across the suite and its two-case rerun. Two independent captures of the 25 fixture and player states had identical computed styles.

The real desktop smoke harness passed all 82 checks on the installed PTU archive using the supplied snapshot directory. A queued transition in this catalog can be more than a minute away. The Game Inputs check now allows the playing piece to reach its exit cue before timing out.

## Phase 2 · Component state

Selection, playback, layout, version status, and frame-driven meter and mixer state are expressed in ARIA or data attributes. Models return the selected version, comparison role and listening history as facts. Control lookups use a ref or semantic selector.

All 25 computed-style captures matched Phase 1 exactly. The unit tests and type check passed, and all 296 browser cases passed across the full run and three isolated Firefox retries.

## Phase 3 · Shared controls

Every application button uses the shared Button component. Segmented owns its mode switch, filter dots and timing layout. Tabs, SeekBar, PlayButton, Badge, EmptyState, Kicker, LevelMeter, GainFader and ParameterSlider import their own modules. The mixer and parameter views select their layouts explicitly. Bare controls and dialogs use elements.css. The loop timer and history separator own the rules they previously borrowed from primitive stylesheets.

All seven full-player captures matched Phase 2. Three standalone fixtures now show styles that previously loaded only on the full page. Tabs and Segmented gained their borders, dimensions and selected looks. The wrapped SeekBar gained its painted track and overlay positioning. These accounted for all 592 computed-property differences. A repeat capture after the final mixer adjustment showed zero additional differences.

Units, types and all 296 browser cases passed, including two isolated Firefox timing retries. The mixer’s eight browser cases also passed after the final toggle adjustment.

## Phase 4 · Shell and workspace

The header, responsive workspace, sidebars, resize divider, archive picker and indexing card own their modules. The selected view and collapsed sidebar use explicit state. CatalogGate now renders the desk section it styles, which also absorbed the two authoring-desk rules ahead of Phase 5.

A media query had been split across Header.css and Brand.css. The browser hid “◈ SC MUSIC” at all widths. This migration preserves that measured appearance and the existing narrow Windows build-label sizing. The corrected, balanced sheets build without the original syntax warnings.

All seven player captures matched, including the narrow workspace. The isolated transport fixture’s main wrapper now fits its content and no longer inherits workspace grid properties. Those 51 computed values were the only differences. The track and versions fixtures render the same Sidebar component as the player. Units, type checking and all 296 browser cases passed. The two sidebar fixtures also passed their 22 focused browser cases.

## Phase 5 · Library

TrackList, the transport, version bar, mixer, timeline, game state and versions pane use local modules. Library and Music Logic share TransportPanel and TrackTitle so the transport chrome has one owner. The standalone Library fixtures pick up their styles from the components they render.

The first comparison found that the versions tabs expanded to fill the pane after their parent became the last importer. Removing the previously overridden flex setting restored their measured width. The final comparison matched all 25 Phase 4 captures exactly. Units and types passed. All 296 browser cases passed across the suite and its two Firefox retries.

## Phase 6 · Version and export dialogs

Manage versions and Export now load their styles through the components that render them. The global dialog stylesheet has been removed. All 25 computed-style captures matched Phase 5 exactly.

Unit tests and type checking passed. All 296 browser cases passed across the full run and a focused rerun. The keyboard-only held-list test now parks the pointer outside the list and advances the fixture’s 300 ms key timer with Playwright’s clock. This makes the expiry check repeatable in Firefox.

## Phase 7 · Music Logic

The log, Game Inputs, history, seek markers and Where next own their modules. Both seek bars share Tick and SeekMarkers. The quick choices and Where next share OptionButton and OptionKey. History uses the same line families as its filter. The base stylesheet now handles hidden elements and reduced motion throughout the player.

All 25 captures matched Phase 6 apart from two generated keyframe names on Where next options. Both animations retained their timing and appearance. The capture found no newly hidden elements. Units and types passed. All 296 browser cases passed across the suite and targeted reruns. One run lost the static test server during a rebuild. The web fixture now waits for Manage versions to become available before supplying the archive so its index can be saved even when Firefox initializes browser storage slowly.

## Phase 8 · Tokens and close-out

The 97 component modules use the palette in `styles/tokens.css`. The only global imports are tokens, base and elements. The convention tests enforce module ownership and import order, checked local class names, the global file list, and the palette. There are no migration bridges. Repeated control heights (24, 26 and 28 px), the 4 px control radius, and the 11 and 12 px font sizes now have tokens. Two declarations referenced an undefined radius. Removing them preserves the previous square corners.

The plan required both shared Button behavior everywhere and local classes used only for placement when passed to children. Standard actions use Button. Controls with their own appearance render their native button and use `buttonProps` from Button for its classes, variants, semantics and default type. The version manager uses explicit Button sizes for its ordinary actions.

Four color values were merged. Other palette values were preserved.

| Previous value | Final value | Token |
| --- | --- | --- |
| `rgba(31, 60, 82, 0.45)` | `rgba(31, 60, 82, 0.5)` | `--line-subtle` |
| `rgba(31, 60, 82, 0.55)` | `rgba(31, 60, 82, 0.5)` | `--line-subtle` |
| `rgba(255, 255, 255, 0.05)` | `rgba(255, 255, 255, 0.06)` | `--badge-fill` |
| `rgba(255, 255, 255, 0.07)` | `rgba(255, 255, 255, 0.06)` | `--badge-fill` |

Across 25 captures, all 6,500 changed rendered property values were badge backgrounds and separator colors. The other 542,512 changes were newly inherited theme and size tokens. A separate comparison of the seven full-player states against the pre-conversion Phase 2 capture found only those colors, the new tokens and the two scoped animation names.

The minified stylesheets for the web player, packaged renderer and exported-catalog player were byte-identical at 42,177 bytes. The developer guide and the CSS section of the Preact plan describe the final build and ownership rules.

Final validation passed on the completed tree. The unit suite reported 1,389 passes and its existing off-grid gain-fader TODO. Type checking passed, all 296 browser cases passed in one run, and the desktop smoke harness passed all 82 checks using the installed PTU 5.0.204.12554.

## Global bridges

None.
