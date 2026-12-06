# Star Citizen Music Player

A local browser for the PTU soundtrack. Browse location and event bindings, play layered segments on a shared Web Audio clock, and audition the recordings used by each track.

## Start the player

Install Node.js 20 or later and run this in the checkout:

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

# Defaults: D:\Star Citizen\StarCitizen\PTU\Data.p4k -> ../Music/PTU
npm run extract

# Custom install and output folders
npm run extract -- --install 'E:\Games\StarCitizen' --output 'E:\Soundtracks\PTU'
$env:SC_MUSIC_CATALOG = 'E:\Soundtracks\PTU'
npm run start
```

The install path can point to the parent of PTU or PTU itself. A sibling LIVE archive supplies a comparison when present. Extraction reconstructs the catalog, original WEMs, playable FLAC and multichannel WAV files, standalone jukebox recordings, decoded DataCore music logic, XML bindings, soundbank hierarchy, and build diff. The parser targets the local 5.0 PTU archive layout. Changed game formats may require an extractor update.

## Listening

Search the cue library or choose a location. Each entry opens with a playable default. Events that point to the same playback structure share an entry, and the location filter includes locations found through those aliases. Unnamed music is also available.

Choose a **Variation** or **Shuffle variations** to hear another rendition. Some layers also offer alternate takes. During playback, a variation change uses a supported authored transition when its timing window is available. Otherwise playback starts at the beginning of the chosen rendition. These are listener-selected previews of recovered arrangements.

Expand **Parts** for the layer timeline, solo and mute controls, individual recording auditions and embedded loops.

Use **Download** beside Play for the selected variation or **Download part** under Parts for a complete recording. Original files retain their decoded format and channels. A cue mix renders one stereo pass at 48 kHz with the current takes, mutes and solo. Downloads support float WAV mixes, MP3 (128/192/320 kbps), Ogg Vorbis (quality 4/7), and Ogg Opus (96/160 kbps). Compressed multichannel exports are mixed to stereo.

## Repository contents

The repository contains the website, local HTTP server and extraction code. Generated catalogs, recordings, game archives and third-party tool binaries stay local. The extractor obtains [wwiser](https://github.com/bnnm/wwiser) for bank decoding and [vgmstream](https://github.com/vgmstream/vgmstream) for audio decoding. FFmpeg is provided by imageio-ffmpeg. Star Citizen and its music belong to their respective owners. This is an unofficial project.

To publish the code, create an empty GitHub repository, add its URL as the `origin` remote, and push the local `main` branch.
