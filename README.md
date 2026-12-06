# Star Citizen Music Player

A local music player for Star Citizen. Browse cues by location, play layered variations, and audition or download the individual recordings.

## Desktop player from a Star Citizen install

On Windows x64, install Node.js 22.12 or newer, Python 3.12 and Git, then run:

```sh
npm ci
npm run desktop
```

On first launch select **Choose install** and pick the exact folder containing `Data.p4k`. The app remembers your selection. Use **Change install** to switch folders. The first run downloads the local parsing tools if needed and indexes the installed archive. The indexing bar shows completed stages and the recording count. Keep the game install available during indexing and playback.

The app stores the cue graph, recording metadata and archive offsets in Electron's **IndexedDB**. At launch it checks the install path, build ID, archive size and a hash of the archive directory. A matching installation reuses the index. A changed installation gets a new index, which replaces the previous one for that install after a successful build.

Playing a cue reads the selected recordings from `Data.p4k` and decodes them to PCM WAV on demand. Recently used audio is retained in memory. Downloading the original decoded recording in desktop mode saves WAV, or Ogg for a standalone jukebox recording. The Windows desktop player currently runs from the checkout.

## Browser player from an exported catalog

Install Node.js 22.12 or later and run this in the checkout:

```sh
npm ci
npm run start
```

Open **http://127.0.0.1:4173**. The encoder is installed locally by npm and loaded only for conversions. By default it reads the catalog at `../Music/PTU`, relative to the repository. To use another folder, set `SC_MUSIC_CATALOG` to the directory containing `catalog.json`. Set `PORT` to change the local port. Stop the server with Ctrl+C.

## Extract from a game installation

The extraction commands target **Windows x64** and require Python 3.12 on PATH as `python`, Git, and internet access for the initial tool download. Allow about 40 GB of free working space on the output drive. Extraction reads the installed archives and assembles a fresh catalog beside the chosen destination before moving it into place. Choose an unused output directory so an existing catalog remains available.

```powershell
# Optional: download the pinned extraction tools ahead of time
npm run extract:setup

# Export the selected folder to ../Music/<folder name>
npm run extract -- --install 'E:\Games\StarCitizen\LIVE'

# Custom install and output folders
npm run extract -- --install 'E:\Games\StarCitizen\PTU' --output 'E:\Soundtracks\PTU'
$env:SC_MUSIC_CATALOG = 'E:\Soundtracks\PTU'
npm run start
```

The install path must directly contain Data.p4k. For a build comparison, pass a second folder explicitly with `--compare`. Extraction reconstructs the catalog, original WEMs, playable FLAC and multichannel WAV files, standalone jukebox recordings, decoded DataCore music logic, XML bindings, soundbank hierarchy, and build diff. The parser targets the local 5.0 PTU archive layout. Changed game formats may require an extractor update.

## Listening

Search the cue library or choose a location. Each entry opens with a playable default. Events that point to the same playback structure share an entry, and the location filter includes locations found through those aliases. Unnamed music is also available.

Choose a **Variation** or **Shuffle variations** to hear another rendition. Some layers also offer alternate takes. During playback, a variation change uses a supported authored transition when its timing window is available. Otherwise playback starts at the beginning of the chosen rendition. These are listener-selected previews of recovered arrangements.

Use the transport to pause or seek. **Original** reconstructs the authored clips, static voice levels and inherited gain. Clip volume and fade envelopes use their catalog points, with linear approximations for curved ramps. Runtime game-state mixing, bus processing and effects can change the in-game result.

The mixing desk shows layer levels and stereo master output. Touching a fader, mute, solo or take switches to **My mix**. Switch between Original and My mix at the same position. Double-click a gain fader to restore its original level. Multiple solos can be active. **Save as variation** stores the base segment, chosen takes, levels and mutes in a separate local IndexedDB database. Solo is audition-only. Recall a named mix under **My variations**. Browser and desktop profiles keep separate collections.

Expand **Parts** for the layer timeline, individual recording auditions and embedded loops.

Use **Download** beside Play for the selected variation or **Download part** under Parts for a complete recording. Original files retain their decoded format and channels. A cue mix renders one stereo pass at 48 kHz with the current takes, mutes and solo. Downloads support float WAV mixes, MP3 (128/192/320 kbps), Ogg Vorbis (quality 4/7), and Ogg Opus (96/160 kbps). Compressed multichannel exports are mixed to stereo.

## Repository contents

The repository contains the website, local HTTP server and extraction code. Generated catalogs, recordings, game archives and third-party tool binaries stay local. The extractor obtains [wwiser](https://github.com/bnnm/wwiser) for bank decoding and [vgmstream](https://github.com/vgmstream/vgmstream) for audio decoding. FFmpeg is provided by imageio-ffmpeg. Star Citizen and its music belong to their respective owners. This is an unofficial project.

To publish the code, create an empty GitHub repository, add its URL as the `origin` remote, and push the local `main` branch.
