# Star Citizen Music Player

A local music player for Star Citizen. Browse cues by location, play layered variations, and audition or download the individual recordings.

## Desktop player from a Star Citizen install

Install Node.js 22.15 or newer, then run the following commands. The desktop workflow has been tested on Windows x64.

```sh
npm ci
npm run desktop
```

On first launch select **Choose install** and pick the exact folder containing `Data.p4k`. The app remembers your selection. Use **Change install** to switch folders. Electron indexes the installed archive in a JavaScript worker. The first desktop launch may download Electron itself. Once Electron and the decoder are installed, indexing and playback work offline. The indexing bar uses soundbank and recording counts when available and estimates progress during other stages. Keep the game install available during indexing and playback.

The app stores the cue graph, recording metadata and archive offsets in Electron's **IndexedDB**. At launch it checks the install path, build ID, archive size and a hash of the archive directory. A matching installation reuses the index. A changed installation gets a new index, which replaces the previous one for that install after a successful build.

Playing a cue reads the selected recordings from `Data.p4k` and decodes them to PCM WAV on demand. Recently used audio is retained in memory. Downloading the original decoded recording in desktop mode saves WAV, or Ogg for a standalone jukebox recording. The Windows desktop player currently runs from the checkout.

## Browser player from an exported catalog

Install Node.js 22.15 or later and run this in the checkout:

```sh
npm ci
npm run start
```

Open **http://127.0.0.1:4173**. The encoder is installed locally by npm and loaded only for conversions. By default it reads the catalog at `../Music/PTU`, relative to the repository. To use another folder, set `SC_MUSIC_CATALOG` to the directory containing `catalog.json`. Set `PORT` to change the local port. Stop the server with Ctrl+C.

## Extract from a game installation

The same JavaScript reader powers the CLI. During `npm ci`, setup downloads the pinned vgmstream WebAssembly decoder and verifies its SHA-256 digest. The FFmpeg WebAssembly encoder is an npm dependency. Allow space for the exported catalog and recordings (about 12 GB for the tested PTU build). Extraction reads the installed archives and assembles a fresh catalog beside the chosen destination before moving it into place. Choose an unused output directory so an existing catalog remains available.

```powershell
# Cache the WASM decoder if npm install scripts were skipped
npm run extract:setup

# Export the selected folder to ../Music/<folder name>
npm run extract -- --install 'E:\Games\StarCitizen\LIVE'

# Custom install and output folders
npm run extract -- --install 'E:\Games\StarCitizen\PTU' --output 'E:\Soundtracks\PTU'
$env:SC_MUSIC_CATALOG = 'E:\Soundtracks\PTU'
npm run start
```

The install path must directly contain Data.p4k. For a build comparison, pass a second folder explicitly with `--compare`. Extraction reconstructs the catalog, original WEMs, playable FLAC and multichannel WAV files, standalone jukebox recordings, decoded DataCore music logic, XML bindings, per-bank JSON hierarchy, and build diff. Each hierarchy includes the chunk directory, HIRC object offsets, embedded-media locations, and recovered music fields. The original banks are under `sources`. The parser targets the local 5.0 PTU archive layout. Changed game formats may require an extractor update.

## Listening

Search the cue library or choose a location. Each entry opens with a playable default. Events that point to the same playback structure share an entry, and the location filter includes locations found through those aliases. Unnamed music is also available.

Choose a **Variation** or **Shuffle variations** to hear another rendition. Some layers also offer alternate takes. During playback, a variation change uses a supported authored transition when its timing window is available. Otherwise playback starts at the beginning of the chosen rendition. These are listener-selected previews of recovered arrangements.

Use the transport to pause or seek. **Original** reconstructs the authored clips, static voice levels and inherited gain. Clip volume and fade envelopes use their catalog points, with linear approximations for curved ramps. Runtime game-state mixing, bus processing and effects can change the in-game result.

The mixing desk shows layer levels and stereo master output. Touching a fader, mute, solo or take switches to **My mix**. Switch between Original and My mix at the same position. Double-click a gain fader to restore its original level. Multiple solos can be active. **Save as variation** stores the base segment, chosen takes, levels and mutes in a separate local IndexedDB database. Solo is audition-only. Recall a named mix under **My variations**. Browser and desktop profiles keep separate collections.

Expand **Parts** for the layer timeline, individual recording auditions and embedded loops.

Use **Download** beside Play for the selected variation or **Download part** under Parts for a complete recording. Original files retain their decoded format and channels. A cue mix renders one stereo pass at 48 kHz with the current takes, mutes and solo. Downloads support float WAV mixes, MP3 (128/192/320 kbps), Ogg Vorbis (quality 4/7), and Ogg Opus (96/160 kbps). Compressed multichannel exports are mixed to stereo.

## Working on the player

Run `npm test` for the indexer, conversion, desktop audio service and mixer tests. The tests use small fixtures and run without a game installation.

| To change | Start here |
| --- | --- |
| Indexing a game install | `extractor/catalog.js` coordinates discovery, soundbank parsing, cue assembly, and recording lookup. Both the CLI and Electron use it. |
| Branches, transitions, and layer order | `extractor/cue-graph.js` takes trigger bindings and per-bank parse results. It merges results in archive path order to resolve duplicate IDs consistently. |
| Writing an export or converting audio | `extractor/export.js` selects the outputs. `artifacts.js` writes recovered sources and originals. `wem-decoder.js` and `flac-encoder.js` expose byte-in, byte-out operations used by the conversion worker. |
| Desktop install selection and playback | `desktop/install.cjs` identifies an archive. `desktop/audio-service.cjs` serves audio ranges and owns the decoded recording cache. |
| Mixer and variation editing | `public/mix-state.js` handles takes, gains, mute, solo and layer repair. The view modules render controls and forward user actions to `public/app.js`. |

## Repository contents

The repository contains the website, local HTTP server and extraction code. Generated catalogs, recordings, game archives and third-party tool binaries stay local. The JavaScript Wwise v154 reader uses format research from [wwiser](https://github.com/bnnm/wwiser). Node workers run the official [vgmstream r2168 WebAssembly decoder](https://github.com/vgmstream/vgmstream/releases/tag/r2168) and the same FFmpeg WebAssembly core as the browser encoder. Star Citizen and its music belong to their respective owners. This is an unofficial project.

To publish the code, create an empty GitHub repository, add its URL as the `origin` remote, and push the local `main` branch.
