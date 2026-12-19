import { statSync } from "node:fs";
import path from "node:path";

const help = {
  start: `Serve an exported catalog at http://127.0.0.1:4173.

  PowerShell
    $env:SC_MUSIC_CATALOG = "./LIVE-catalog"
    npm start

  Linux
    SC_MUSIC_CATALOG=./LIVE-catalog npm start

SC_MUSIC_CATALOG must point to the folder containing catalog.json.
Set PORT to change the port. Press Ctrl+C to stop the server.`,

  desktop: `Open the desktop player in Electron from this checkout.

  npm run desktop

In Manage versions, choose Add install and select the folder containing Data.p4k.
The app remembers the folder for future launches.`,

  "extract:setup": `Download and verify the audio decoder in .extract-tools/.

  npm run extract:setup

The postinstall hook (npm run postinstall) does this automatically during npm ci.
Run it manually if install scripts were skipped.`,

  extract: String.raw`Export a playable music catalog
  npm run extract -- --install "D:\Star Citizen\StarCitizen\LIVE" --output ".\LIVE-catalog"

Save a snapshot in snapshots/<CHANNEL>-<version>.json.gz
  npm run extract -- --snapshot "D:\Star Citizen\StarCitizen\LIVE"
  npm run extract -- --snapshot --install "D:\Star Citizen\StarCitizen\PTU"

The folder name supplies the channel and build_manifest.id supplies the version.
Rebuilding the same channel and version updates its existing snapshot.

Options
  --install <folder>  Folder containing Data.p4k
  --snapshot [folder] Write an importable index from this folder or --install
  --output <path>     New catalog folder or index file. Optional for snapshots.
                      Use a new .json or .json.gz file to override automatic naming.
  --compare <folder>  Compare with a second installation
  --keep-research     Include soundbanks, XML and research reports
  --index-only        Write only the catalog index as JSON
  --setup             Install the audio decoder and exit`,

  snapshots: `Build music indexes for the installations in package.json.

  npm run snapshots
  npm run build:snapshots

Set config.starCitizenInstalls to folders containing Data.p4k and build_manifest.id.
Both commands write to snapshots/ and replace indexes for matching builds.
For one installation, use npm run extract -- --snapshot "<install folder>".`,

  build: `Build the static web player and bundle the indexes in snapshots/.

  npm run build

This replaces dist/web/. Serve that folder at the root of an HTTPS site.
Listeners supply their own Data.p4k.`,

  "build:renderer": `Build the player interface for desktop packaging or static hosting.

  npm run build:renderer

This replaces renderer/. For static hosting, add the decoder afterwards
with npm run build:decoder -- renderer. See docs/nginx.md.`,

  "build:catalog": `Build a site and song pages for an exported catalog.

  npm run build:catalog -- --catalog "./LIVE-catalog" --origin https://music.example.com

  --catalog <folder>  Export folder containing catalog.json
  --origin <url>      Public HTTP or HTTPS origin without a path

This replaces dist/catalog-site/. Keep the catalog outside that folder
and serve it under /data/ as described in docs/nginx.md.`,

  "build:decoder": `Copy the browser audio decoder into a site's decoder/ folder.

  npm run build:decoder -- renderer

Pass the site folder as the only argument. This example writes to renderer/decoder/.`,

  "build:wasm": `Recompile the extractor's C modules with clang for WebAssembly.

  npm run build:wasm

Install LLVM or set CLANG to the compiler path. This rewrites
extractor/xml-kernel-wasm.ts and extractor/directory-walk-wasm.ts.`,

  test: `Run the Node.js unit tests for the player, extractor and UI models.

  npm test

The tests use fixtures. No game installation is required.
To run one file, use node --test test/unit/extractor/cli-options.test.js.`,

  "test:browser": `Rebuild dist/web/ and run the Playwright browser and desktop tests.

  npm run test:browser
  npm run test:browser -- --project=chromium

Install browsers with npx playwright install chromium firefox.
Use --project to select chromium, firefox or desktop. The desktop tests need
a display. Run npx playwright test --help for all Playwright options.`,

  typecheck: `Check the TypeScript sources using tsconfig.json without emitting files.

  npm run typecheck
  npm run typecheck -- --pretty false

Run npx tsc --help for compiler options.`,

  smoke: `Check desktop playback using a temporary copy of an indexed profile.

  npm run smoke
  npm run smoke -- --shots test-results/smoke

  --shots <folder>  Save screenshots in this folder
  --keep            Leave Electron open until you press Ctrl+C

Requires a display and an indexed install with Data.p4k still available.
Set SC_MUSIC_SMOKE_PROFILE to copy another profile. Exit code 77 means skipped.`,

  "release:windows": `Rebuild renderer/ and package a Windows x64 portable executable in dist/.

  npm run release:windows

This runs electron-builder locally with publishing disabled.
Run npx electron-builder --help for packaging options.`,

  "release:linux": `Rebuild renderer/ and package a Linux x86-64 AppImage in dist/.

  npm run release:linux

This runs electron-builder locally with publishing disabled.
Run npx electron-builder --help for packaging options.`,
};

type Command = keyof typeof help;

function usage(command: Command) {
  return help[command] + "\n\nKeep the standalone -- so npm forwards the options.\n" +
    "  npm run " + command + " -- --help";
}

export function usageError(command: Command, error: unknown): never {
  console.error(error instanceof Error ? error.message : error);
  console.error("\n" + usage(command));
  process.exit(1);
}

export function requireFile(command: Command, folder: string, name: string) {
  if (!statSync(path.join(folder, name), { throwIfNoEntry: false })?.isFile())
    usageError(command, "Expected " + name + " in " + folder);
}

export function showHelp(command: Command) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage(command));
    process.exit(0);
  }
}

// Only handle argument errors here. Failures during a build or export keep their diagnostics.
export function cliArgs<T>(command: Command, parse: (args: string[]) => T): T {
  showHelp(command);
  try {
    return parse(process.argv.slice(2));
  } catch (error) {
    usageError(command, error);
  }
}

export function noArgs(command: Command) {
  cliArgs(command, args => {
    if (args.length) throw Error("Unexpected argument " + args[0]);
  });
}
