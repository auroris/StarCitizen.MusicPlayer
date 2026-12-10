# CSS Modules migration log

## Phase 0 · Groundwork

Both page entries reach the global stylesheet through the first import in `src/ui/app.ts`. esbuild emits CSS beside the page script. The desktop, local server, static web and exported catalog hosts expose that output as `/style.css`. The component fixture bundler uses the same nesting and missing-import settings as the page build.

The convention test checks ownership and selector usage as components acquire modules. The manual style comparison tool captures component fixtures and player states in Chromium. Its commands are in [Developing and releasing](developing.md#styles).

The minified `renderer/style.css` and `dist/web/style.css` each matched their fresh build at `c2c1b8e` byte for byte (42,096 bytes, SHA-256 `6ea1135b9e6aa9dbf4c02dde2aceeef18ba5cc8ebda4b395b31ef27e815b1660`). There was no visual change. A compiler probe verified scoped class names, flattened nesting and a build error for a missing class.

Unit tests and type checking passed. All 296 browser cases passed across the full run and the five-case rerun. One fixture correction was needed. The checkout includes two real published indexes, so the single-version dialog case now supplies an empty published list. The manual comparison uses the same fixture and parks the pointer before capture to make hover styles repeatable.

## Global bridges

None.
