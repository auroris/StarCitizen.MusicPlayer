# Star Citizen Music Player

Listen to the music in your Star Citizen installation. Browse tracks by location, mix their individual layers, or set up a flight or combat situation and hear how the game's music responds.

![Windows supported](https://raw.githubusercontent.com/auroris/AurorisNet.Build/main/badges/windows.svg)
![Linux supported](https://raw.githubusercontent.com/auroris/AurorisNet.Build/main/badges/linux.svg)

![The player running Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1, with game-state controls, mixer levels and the 14-layer timeline visible](docs/images/player.png)

## Play in a web browser

On the hosted player, choose **Open Data.p4k** and select the file inside your game's `LIVE` or `PTU` folder. The browser indexes the archive locally and reads each recording as you play it. On later visits, select the file again for playback or choose **Browse saved index** to explore the last catalog. The website identifies builds by archive fingerprint because the file picker grants access only to the selected file.

Choose **Manage versions** to open a published snapshot or use it as a comparison baseline. The browser downloads a snapshot when you open it or apply the comparison, then caches it for later visits. Add a `.json` or `.json.gz` music index to `snapshots/` to include it in the next website build.

## Play in the desktop app

1. Download the portable Windows x64 executable or Linux x86-64 AppImage from [GitHub Releases](https://github.com/auroris/StarCitizen.MusicPlayer/releases). On Linux, mark the AppImage executable before opening it.
2. Open **Manage versions**, choose **Add install**, and select the game folder containing `Data.p4k`, such as `LIVE` or `PTU`. The player indexes the music and remembers the installation.
3. In **Library**, search for a track or filter by location. Select a track to start playback. Keep the game archive available while listening. The player reads and decodes recordings as you play them.

## Explore the music

- **Hear the layers.** To try the cue pictured above, search for `TSG Solo` in a build that includes Nyx and select **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**. Move **SC Music FPS Intensity** during playback to hear the balance change, or solo a layer to hear its part.
- **Make a mix.** For cues with multiple arrangements (such as **Nyx System · TSG**), choose a version or click **Shuffle**. Adjust the faders, then switch between **Original** and **Custom** to compare. **Save mix** keeps your settings. **Download** exports the arrangement as WAV, MP3, Ogg Vorbis, or Ogg Opus.
- **Follow the game's music rules.** In **Music Logic**, choose a location and conditions — or click **Play in Music Logic** from a Library cue — to follow the game's playlists, timers, and transitions. Seek back through the log to replay a transition or try a different choice.
- **Compare game builds.** In **Manage versions**, choose a Library build and a **Compare** baseline. **Added only** shows new cues and cues with newly indexed recordings. You can import the [4.10 LIVE index](snapshots/LIVE-4.10.201.48085.json.gz) for comparison.

## Documentation

| Guide | Covers |
| --- | --- |
| [Library mode](docs/library.md) | Browsing, Game state controls, mixing desk, saved mixes, versions, shared cues, timeline, downloads, shortcuts |
| [Music Logic mode](docs/music-logic.md) | Game Inputs, interactive audio log, choices, seeking, branching, saving/loading/rendering logs |
| [Versions, build comparisons, and browser mode](docs/versions-and-extraction.md) | Desktop installation indexing, build diffs, `.json.gz` snapshots, CLI extraction, local browser server |
| [Developing and releasing](docs/developing.md) | Local development, test suite, architecture map, desktop packaging, release workflow |

## Run from source

Install Node.js 22.15 or newer and run these commands from the checkout. The install step downloads the audio decoder.

```sh
npm ci
npm run desktop
```

For the static website, run `npm run build` and serve `dist/web` at the root of an HTTPS site or on localhost. To preview it locally, run `npx wrangler@4 dev`. To publish it from a Cloudflare account, run `npx wrangler@4 deploy`. The included Wrangler configuration builds the site and deploys it with Workers Static Assets. The build includes the player and codecs. Users supply their own game archive.

For the local server with pre-extracted audio, [extract a catalog from your installation](docs/versions-and-extraction.md#extract-a-catalog-from-the-cli), then [start the local browser player](docs/versions-and-extraction.md#browser-player-from-an-exported-catalog).

Star Citizen Music Player is an unofficial project. Star Citizen and its music belong to their respective owners.
