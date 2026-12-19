# Star Citizen Music Player

Play and mix the music from your Star Citizen installation at [scmusic.auroris.net](https://scmusic.auroris.net) or in the desktop app. Browse cues by location, balance individual layers, emulate the game's interactive Wwise music rules, and compare game builds.

![MIT license](https://raw.githubusercontent.com/auroris/AurorisNet.Build/main/badges/license-mit.svg)
![Windows supported](https://raw.githubusercontent.com/auroris/AurorisNet.Build/main/badges/windows.svg)
![Linux supported](https://raw.githubusercontent.com/auroris/AurorisNet.Build/main/badges/linux.svg)

![Nyx System · FPS/Flight · Vanduul · Combat playing in the Library, with all 14 mixer strips and their clip lanes visible](docs/images/player.png)

## Play in a web browser

Open [scmusic.auroris.net](https://scmusic.auroris.net), click **Open a Star Citizen Data.p4k**, and pick `Data.p4k` from your `LIVE` or `PTU` folder. Indexing, caching, and on-demand audio decoding run locally in the browser. Library playback, mixing, Music Logic, audio exports, and build comparisons work the same way as in the desktop app.

Most browsers grant file access for one visit, so pick `Data.p4k` again on later visits for playback; Chrome and Edge can remember the file for quick reopening (see [Web player](docs/versions-and-extraction.md#web-player-scmusicaurorisnet)). Matching archives reuse the cached index immediately. Open **Manage versions** and select a saved index to browse its catalog without audio.

The site publishes indexes of some game builds. When the `Data.p4k` you pick is one of them, the player downloads that index and opens with it instead of indexing the archive, and shows the build by its game version (`LIVE / 4.10.201.48085`). Any other archive is indexed in the browser and shown by its archive size, since only the selected file is readable. Open **Manage versions** to browse a published snapshot without the archive, or use it as a comparison baseline. Snapshots download on demand and stay cached in browser storage.

## Play in the desktop app

1. Download the portable Windows x64 executable or Linux x86-64 AppImage from [GitHub Releases](https://github.com/auroris/StarCitizen.MusicPlayer/releases) (mark the AppImage executable on Linux).
2. Open **Manage versions**, click **Add install**, and select a folder containing `Data.p4k` (`LIVE`, `PTU`, etc.). The app indexes the archive, remembers the folder across launches, and re-indexes on game updates.
3. Select a track in **Library** to play. Recordings decode directly from `Data.p4k` on demand, so keep the archive accessible.

To rebuild a cached index or start with an empty Library, see [Reset the desktop cache and storage](docs/versions-and-extraction.md#reset-the-desktop-cache-and-storage).

## Explore the music

- **Inspect layers:** In a build with Nyx, search `TSG Solo` and open **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**. Adjust **SC Music FPS Intensity** during playback or solo individual layers.
- **Build mixes:** On multi-version cues (such as **Nyx System · TSG**), switch versions and adjust faders. **Game state → Reset** restores the original mix. **Export track** exports WAV, MP3, Ogg Vorbis, or Ogg Opus.
- **Emulate game rules:** In **Music Logic** (or via **Play in Music Logic** from a Library cue), set location and combat conditions to follow Wwise playlists, timers, and transitions. Seek through the log to replay or branch from any point.
- **Compare builds:** In **Manage versions**, select a Library build and a **Compare** baseline, then enable **Added only** to filter for new cues and newly indexed recordings. Use v2 indexes generated from the builds you want to compare.

## Documentation

| Guide | Covers |
| --- | --- |
| [Library mode](docs/library.md) | Browsing, Game state controls, mixer, versions, shared stems, timeline, exports, shortcuts |
| [Music Logic mode](docs/music-logic.md) | Game Inputs, interactive audio log, branching, seeking, lookahead, log save/load/render |
| [Versions, build comparisons, and browser mode](docs/versions-and-extraction.md) | Version management, build diffs, `.json.gz` snapshots, web player, CLI extraction, local catalog server |
| [Serve an exported catalog with nginx](docs/nginx.md) | Static hosting for the player, the game's recordings read by range request, the audio decoder and encoder |
| [Developing and releasing](docs/developing.md) | Setup, tests, smoke harness, architecture map, security boundaries, packaging, release workflow |

## Run from source

Requires Node.js 24+. `npm ci` installs dependencies and downloads the pinned `vgmstream` WebAssembly decoder.

```sh
npm ci
npm run desktop
```

Run `npm run` to list commands. For examples and required settings, use `npm run <name> -- --help`. The standalone `--` tells npm to pass the remaining options to the command.

```sh
npm run extract -- --help
npm run build:catalog -- --help
npm run smoke -- --help
```

- **Static website:** Run `npm run build` and serve `dist/web` at the root of an HTTPS origin or localhost. Use `npx wrangler@4 pages dev dist/web` to preview locally. Cloudflare Pages builds and publishes the site from `main` using `npm run build` and the `dist/web` output directory. The build bundles the player, codecs, and v2 `.json` or `.json.gz` indexes in `snapshots/`; users supply `Data.p4k`.
- **Local catalog server:** [Extract a catalog from the CLI](docs/versions-and-extraction.md#extract-a-catalog-from-the-cli), then [run the local browser server](docs/versions-and-extraction.md#browser-player-from-an-exported-catalog).

Star Citizen Music Player is an unofficial project. Star Citizen and its music belong to their respective owners.

<p align="right">
  <img src="public/icons/made-by-the-community.png" alt="Made by the Community" width="80" height="80">
</p>
