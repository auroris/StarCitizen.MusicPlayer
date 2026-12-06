# Star Citizen Music Player

A local browser for the PTU soundtrack. Browse location and event bindings, play layered segments on a shared Web Audio clock, and audition the recordings used by each track.

## Start the player

Install Node.js 20 or later and run this in the checkout:

```sh
npm run start
```

Open **http://127.0.0.1:4173**. The player has no npm dependencies. By default it reads the catalog at `../Music/PTU`, relative to the repository. To use another folder, set `SC_MUSIC_CATALOG` to the directory containing `catalog.json`. Set `PORT` to change the local port. Stop the server with Ctrl+C.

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

- **Locations** filters events by system and searches location names and binding paths. **Events** includes controls such as switching state and stopping music. Playable events expose recordings or candidate segments.
- Select a branch and rendition when the outcome depends on game state. Track rows show the clip position in the segment. **Mute** and **Solo** keep the playback clock running. Use the recording button to hear a complete source or **Loop** to audition its embedded loop points.
- **Parts** searches all segments and media IDs. Segment `64910245` is a two-layer example. Its second layer enters at 4.8 seconds.
- While playing a segment, choose a destination and **Queue transition**. Supported rules synchronize at an exit marker, immediately, or on the next beat or bar. The player handles marker entry, pre-entry, post-exit and zero-offset linear fades. When a rule needs a transition segment, a custom cue, a different fade shape or another unsupported condition, the interface offers the destination for separate audition.
- This is a listening interface for the recovered graph. The listener selects runtime branches, variants and transitions. In-game state simulation, automatic traversal of arbitrary nested random playlists, RTPC mix curves and game effects are outside the current player.

## Repository contents

The repository contains the website, local HTTP server and extraction code. Generated catalogs, recordings, game archives and third-party tool binaries stay local. The extractor obtains [wwiser](https://github.com/bnnm/wwiser) for bank decoding and [vgmstream](https://github.com/vgmstream/vgmstream) for audio decoding. FFmpeg is provided by imageio-ffmpeg. Star Citizen and its music belong to their respective owners. This is an unofficial project.

To publish the code, create an empty GitHub repository, add its URL as the `origin` remote, and push the local `main` branch.
