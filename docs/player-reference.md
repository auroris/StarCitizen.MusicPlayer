# Star Citizen Music Player reference

A local music player for Star Citizen. Browse cues by location, play layered variations, and audition or download the individual recordings.

## Desktop player from a Star Citizen install

Download the portable Windows x64 EXE or Linux x86-64 AppImage from [GitHub Releases](https://github.com/auroris/StarCitizen.MusicPlayer/releases). On Linux, mark the AppImage executable before opening it. Both downloads include Electron and the audio decoder.

To run from source, install Node.js 22.15 or newer, then run the following commands.

```sh
npm ci
npm run desktop
```

Open **Manage versions** and choose **Add install**, then pick the folder containing `Data.p4k`. The player remembers your selection. Electron indexes the installed archive in a JavaScript worker. The first desktop launch from source may download Electron itself. Once Electron and the decoder are installed, indexing and playback work offline. The indexing bar uses soundbank and recording counts when available and estimates progress during other stages. Keep the game install available during indexing and playback.

The app stores the cue graph, recording metadata and archive offsets in Electron's **IndexedDB**. At launch it checks the install path, build ID, archive size and a hash of the archive directory. A matching installation reuses the index. After a successful update, the player keeps the previous index for that installation and compares against it in the Library. **Added only** shows new cues and cues containing newly indexed recordings. Hover over a recording count to see the recording IDs.

**Manage versions** lists every indexed or imported build. Select a Library version and an optional comparison baseline (**Compare**), then open it or apply the comparison. You can browse and compare saved builds after removing their installations. Playback requires the matching game archive.

Each saved build has an **Export** button that saves it as a single JSON file. **Import index** (or dropping a `.json` file onto the dialog) adds the file to the local database and selects it. The current Library stays open until you open the selected version. For playback, the app checks the saved recording offsets against a digest from local indexing. If the digest is missing or differs, it rebuilds the index from the installation. The [4.10 LIVE index](../snapshots/LIVE-4.10.201.48085.json) can be imported for comparison.

Playing a cue reads the selected recordings from `Data.p4k` and decodes them to PCM WAV on demand. Recently used audio is retained in memory. Downloading the original decoded recording in desktop mode saves WAV, or Ogg for a standalone jukebox recording.

## Browser player from an exported catalog

After installing dependencies with `npm ci`, select an exported catalog and start the server from the checkout. In PowerShell:

```powershell
$env:SC_MUSIC_CATALOG = Read-Host 'Exported folder containing catalog.json'
npm start
```

Open **http://127.0.0.1:4173**. Set `PORT` to change the local port. Stop the server with Ctrl+C.

## Extract from a game installation

The same JavaScript reader powers the CLI. During `npm ci`, setup downloads the pinned vgmstream WebAssembly decoder and verifies its SHA-256 digest. The FFmpeg WebAssembly encoder is an npm dependency. Allow space for the exported catalog and recordings (about 12 GB for the tested PTU build). Extraction reads the installed archives and assembles a fresh catalog beside the chosen destination before moving it into place. Choose an unused output directory so an existing catalog remains available.

```powershell
# Cache the WASM decoder if npm install scripts were skipped
npm run extract:setup

# Choose the installed folder and an unused destination for the export
$install = Read-Host 'Folder containing Data.p4k'
$catalog = Read-Host 'New catalog folder'
npm run extract -- --install "$install" --output "$catalog"
```

The install path must directly contain Data.p4k. For a build comparison, pass a second folder explicitly with `--compare`. Extraction reconstructs the catalog, original WEMs, playable FLAC and multichannel WAV files, standalone jukebox recordings, decoded DataCore music logic, XML bindings, per-bank JSON hierarchy, and build diff. Each hierarchy includes the chunk directory, HIRC object offsets, embedded-media locations, and recovered music fields. The original banks are under `sources`. The parser targets the archive layout tested with Star Citizen 5.0 PTU. Changed game formats may require an extractor update.

## Listening

Search the cue library or choose a location. Each entry opens with a playable default. An entry an event plays directly carries that event's name. Most in-game music instead sits in one large hierarchy that the game steers with switches, so those entries are named for the switch values that lead to them, such as "Nyx System · Prelude · Mission Complete · Combat". Events that point to the same playback structure share an entry, and the location filter includes locations found through those aliases and switch values. Unnamed music is also available. Some Wwise music objects are game logic: timers built from silent recordings that set states such as combat intensity. Segments and sounds with nothing but silence are left out of the library.

Choose a version in the toolbar (or open the docked **Versions** pane to search, filter, or browse cues sharing recordings) or click **Shuffle** to hear another rendition. Use `[` and `]` to step between versions. Some layers also offer alternate takes. During playback, selecting a version starts the chosen rendition from the beginning. While paused, selecting a version leaves it ready to play. These are listener-selected previews of recovered arrangements.

Use the transport to pause or seek. **Original** reconstructs the authored clips, static voice levels and inherited gain. Clip volume and fade envelopes follow their catalog points and curve shapes, and a clip stretched beyond its recording repeats it.

Wwise does not fix the mix when a cue starts. The game keeps moving it through states, such as combat intensity, and game parameters, such as music intensity or a boss's health. When either reaches the selected music, a **Game state** panel appears above the mixing desk. Choosing a state changes the layers the way the game would: at the group's authored sync point (immediately, or on the next beat, bar or grid line) and over its authored transition time. Sliders set game parameters, which follow their volume curves at once. Double-click a slider to return it to the game's default. Everything starts where the game's music starts: the states its global music event and the silent logic timers set. Opening an entry also sets the switch values that lead to it, so an entry named "… · Combat" opens in combat with its combat layers audible. **Reset** returns to the starting point. The panel notes when the current values leave layers silent. A layer that switches recordings with the game state restarts playback at the same position. Downloads render the game state you are hearing.

Filters, pitch and playback-speed changes, bus processing and effects are not reproduced, so the in-game result can still differ.

The mixing desk shows layer levels and stereo master output. Touching a fader, mute, solo or take switches to **Custom**. Switch between **Original** and **Custom** at the same position. Right-click a gain fader for `0.0 dB`, or double-click it (or click its dB readout) to restore its original level. Multiple solos can be active. **Save mix** stores the base segment, chosen takes, levels and mutes in a separate local IndexedDB database. Solo is audition-only. Saved mixes appear as chips beside the mode toggle. Browser and desktop profiles keep separate collections.

Use **Timeline & Clips** below the mixer for the layer timeline, individual recording auditions and embedded loops.

### Music Logic

**Music Logic** plays the music the way the game would, for a situation you set, and keeps an audio log of it. Choose the star system, location, flight type, combat intensity and so on, then press **Begin**. The player follows the game's own rules from there: it picks the piece the switches lead to, plays its playlist without gaps, fires the events placed inside the music and runs the silent logic timers alongside. Those timers matter: raising the music intensity moves a timer to its next stage, which sets the combat state a little later, which in turn changes the music and its layers.

Each piece the music plays is added to the top of the log, with a choice of what comes next: carry on with the playlist, finish, or move to one of the situations reachable from here. **Finish** is offered when a piece goes on after the point where the music would move on: it plays that ending out and stops. Carrying on is preselected while the playlist leads to a different piece. When it would only play the same piece again, Finish is preselected where offered; pick anything else afterwards and the music carries straight on from there. A choice is heard when the piece ends, with the authored fades and transition pieces; you can change your mind at any time (a late pick after the transition has been queued switches right away). Under **If I don't pick**:

- **Carry on** starts with "carry on" selected (or "finish", where a piece has an ending), so the music goes on if you leave it.
- **Hold** selects nothing. At the end of the piece it plays again until you choose.

The game can still move the music on its own, for example when a timer raises the combat state; the entry then ends early and the new piece follows.

The seek bar at the top spans the whole log, and every entry has its own. Seeking into an earlier entry restarts the music there and replays the log: the same pieces and your choices come round again. Choosing differently in an earlier entry removes the entries after it and carries on from there. Switching to the Library pauses Music Logic with its controller and pending transitions intact. Seeking shows the recorded inputs at the playhead, including while paused. Changing an input there discards later entries and state changes. Logs saved before timed state recording use the entry’s starting values. **Game Inputs** shows the controls used by the current music and controller branches. Changing an input during playback keeps the log. Each piece lists timestamped input changes, game decisions and scheduled transitions. **Reset** clears the log back to your situation. In the Library, **Play in Music Logic** appears in **Game state** for eligible variations. It starts a new log with the displayed variation, selected takes and current game state. **Save Log** writes the entries and their choices to a JSON file. **Load Log** opens that file with the same catalog and pauses at the first entry. You can seek to any entry before pressing Play. **Download** saves the whole log as one stereo mix in the same formats as the Library.

While a piece plays, the player decodes the first piece of every option, one recording at a time, so a choice does not wait for loading. It keeps up to 1.5 GB of decoded audio ready for this, or 0.5 GB where the browser reports less than 8 GB of memory.

Music Logic needs a catalog with game state data; older browser exports show a note instead. Stingers, seeking actions and the game's other sound effects are not played. A switch track keeps the take it started with until its piece ends. Transitions that enter at the source's last exit time start at the entry cue instead, and a jump to a playlist item the catalog lacks starts the playlist from the top. New logs checkpoint the controller playlists, timers, delayed cues and transition boundaries. Seeking or branching restores those schedules relative to the playhead. Logs saved before controller checkpoints restart the silent timers from the recorded game state. A download uses the game state each piece started with; changes in the middle of a piece are not rendered. Everything noted above for Library playback also applies.

Use **Download** in the transport bar for the selected version or the download icon (`↓`) under **Timeline & Clips** for a complete recording. Original files retain their decoded format and channels. A cue mix renders one stereo pass at 48 kHz with the current takes, mutes and solo. Downloads support float WAV mixes, MP3 (128/192/320 kbps), Ogg Vorbis (quality 4/7), and Ogg Opus (96/160 kbps). Compressed multichannel exports are mixed to stereo.

## Working on the player

Run `npm test` for the indexer, conversion, desktop audio service, mixer and Wwise mixing tests. The tests use small fixtures and run without a game installation.

| To change | Start here |
| --- | --- |
| Indexing a game install | `extractor/catalog.js` coordinates discovery, soundbank parsing, cue assembly, and recording lookup. Both the CLI and Electron use it. |
| Branches, transitions, and layer order | `extractor/cue-graph.js` takes trigger bindings and per-bank parse results. It merges results in archive path order to resolve duplicate IDs consistently. |
| Library entries and their names | `public/library.js` turns events and the cue graph into the list. It skips silent filler and names switch-driven music from its switch path. |
| Writing an export or converting audio | `extractor/export.js` selects the outputs. `artifacts.js` writes recovered sources and originals. `wem-decoder.js` and `flac-encoder.js` expose byte-in, byte-out operations used by the conversion worker. |
| Desktop install selection and playback | `desktop/install.cjs` identifies an archive. `desktop/audio-service.cjs` serves audio ranges and owns the decoded recording cache. |
| Game-driven mixing | `public/wwise.js` holds the curve shapes, state and game parameter gain, sync points and fades. `public/game-sync-view.js` draws the Game state panel. `extractor/bank.js` reads the state, switch and parameter data, including the defaults in `Init.bnk`. |
| Music Logic mode | `public/conductor.js` runs playback and the log: lanes, playlists, transitions, event cues, choices, seeking and the download render on the audio clock. `public/music-logic.js` holds the pure game logic it uses (switch resolution, playlists, event effects, choices). `public/live-view.js` draws the screen. `test/conductor.test.js` drives the conductor with a fake player and clock. |
| Mixer and variation editing | `public/mix-state.js` handles takes, gains, mute, solo and layer repair. The view modules render controls and forward user actions to `public/app.js`. |

## Repository contents

The repository contains the website, local HTTP server and extraction code. Generated catalogs, recordings, game archives and third-party tool binaries stay local. The JavaScript Wwise v154 reader uses format research from [wwiser](https://github.com/bnnm/wwiser). Node workers run the official [vgmstream r2168 WebAssembly decoder](https://github.com/vgmstream/vgmstream/releases/tag/r2168) and the same FFmpeg WebAssembly core as the browser encoder. Star Citizen and its music belong to their respective owners. This is an unofficial project.

