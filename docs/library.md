# Library mode

Browse music cues in a Star Citizen build, audition Wwise game-state mixing, build and save custom mixes, inspect alternate versions and shared stems, and export audio.

![Nyx System · FPS/Flight · Vanduul · Combat playing with the Nyx track list, game-state controls and 14-layer timeline visible](images/player.png)

## Browse and filter the library

The left sidebar lists playable cues indexed from the active build. Clicking a cue, or moving to it with `↑` / `↓`, selects it and opens its default arrangement. While something is playing, the newly selected cue plays from `0:00`; otherwise selecting does not start playback. Double-click a cue, or press `Enter` in the list, to play it from `0:00`.

In the web player, copy the address bar to share the selected song and variation. Songs in the newest published snapshot have readable `/song/` URLs with Discord previews. Other builds can share local-only selections using hash links. Recipients open an archive or snapshot to browse the linked variation.

- **Search tracks:** Filters by cue name and location tags (for example, `TSG`).
- **Location dropdown:** Filters by star system, planet, mission group, or shared category derived from event aliases and switch values. Choosing **Other music** lists full recordings ≥ 1 minute long whose indexed clips cover under 50% of the source (overlapping excerpts count once), showing a referencing cue, searchable recording ID, used/full duration, and a **Play** button for full-length playback. Choosing **Ambience** lists the room tones, drones and machine sounds that a music bank's mixer holds but no event or music segment plays. Both sit at the bottom of the list, below a rule, under **Extras**, which shows them together the way **All locations** shows every place; **All locations** leaves them out.
- **Badges:** `Nv` (distinct segment versions), `New cue` and `+N rec` (additions relative to the active [comparison baseline](versions-and-extraction.md#compare-game-builds)).
- **Sidebar layout:** Drag the divider (or focus it and press `←` / `→`) to resize; collapse with `◂` or `Ctrl+B` and restore via **▸ Tracks** in the transport bar.

### How cues are named

Direct Wwise event cues keep their event name. Switch-driven cues inside the global music hierarchy take their switch path (for example, **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**). Events resolving to the same playback structure collapse into one entry with merged location tags. Unnamed music segments are included; silent Wwise timer objects used purely for game logic are omitted. Ambience entries are named for the soundbank their sound sits in, numbered within that name (for example, **Room Tone 12**); the takes of one random or layer container are one entry's versions.

## Playback and transport

- **Play / Pause (`Space`):** Starts or pauses playback. Switches to **■ Stop part** or **■ Stop loop** while auditioning an individual recording or embedded loop.
- **Stop (`■`):** Stops playback and resets the playhead to `0:00`.
- **Seek slider:** Scrubs the active arrangement or auditioned recording.
- **↓ Export track:** Opens the [export dialog](#download-mixes-and-recordings) for the active arrangement.
- **Media keys:** `Play`, `Pause`, `Stop`, `Previous Track`, and `Next Track` integrate with the OS media session; track keys step between cue versions.

Switching versions while playing starts the new version immediately; switching while paused cues it at `0:00`.

## Game state controls

The **Game state** row always appears above the mixer, with **Reset** at the far right. Cues with Wwise states or RTPC parameters show their controls below the row. Cues initialize with the game's baseline states plus the switch values on the cue's path.

- **Parameter sliders** (such as **SC Music FPS Intensity**, `0`–`10000` on **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**) evaluate Wwise volume curves immediately. Double-click a slider to restore its default; click **Reset** to restore the cue’s starting states, parameters, and original mix. This also clears fader edits, mutes, solos, and take overrides.
- **State dropdowns** (such as **MUS SC TSG Beats** on **Nyx System · TSG · TSG 1 Arrive**) transition at the group's authored sync point (immediate, next beat, next bar, or grid line) over its authored fade duration. State changes that swap a layer's recording restart playback at the same playhead with the new take.
- **Silence indicator:** When active values silence some or all layers, the **Game state** header reports the silent layer count.
- **Play in Music Logic:** Appears for cues reachable from the global music hierarchy. Switches to [Music Logic mode](music-logic.md) and starts a log from the current game state at the point where the music system reaches the selected version.

> **Playback scope:** The player reconstructs authored clips, static voice levels, inherited gain, clip volume and fade curves, clip looping past source length, and the low-pass and high-pass filters set on tracks and the objects above them (including the game states, game parameters, and clip automation that move them; a parameter that only drives a filter appears under **Game state** like any other). Where the game randomizes a track's or a parent's volume or filters within a range, each start of playback (Play, or a seek while playing) draws a new offset in that range and keeps it while that playback lasts; the layer meters show the level as heard, the fader's base level stays the authored one. Tracks also play through the insert effects set on them or on the objects above them: Parametric EQ, Gain, and an approximation of the Flanger, with the EQ's and Flanger's game-parameter curves (such as the weapons meter, or `propagation_pressurePhysicalAudible` for the Star Marine flanger), which appear under **Game state** too; bypassed slots, effects rendered into the recordings, and other plug-ins are left out (see [Music Logic's playback scope](music-logic.md#playback-scope-and-limits)). Pitch/speed modulation and bus processing are omitted, so tone can differ from in-game output.

## Mixing desk and custom mixes

Each segment layer renders as a channel strip (`L1`, `L2`, …) beside a stereo **Master** strip with L/R meters and a **CLIP** indicator.

Moving a layer fader takes control of that layer’s gain. Click **R** at the top right of its channel strip to return it to game control, including any fade already in progress. Other layers keep their settings. If the applied gain differs from the manual setting, hover over the dB readout to see the gain before Master volume.

![Vanduul combat mix with manual gain on L4 and L6 and mute enabled on L8](images/library-custom-mix.png)

### Channel strip controls

| Control | Action |
| --- | --- |
| **Gain fader** (`-96.0 dB` to `+12.0 dB`, `0.5 dB` steps) | Adjusts layer or Master gain; snaps to `0.0 dB` within `±1 dB`. |
| **Right-click fader** | Sets gain to `0.0 dB`. |
| **Double-click fader** or **click dB readout** | Restores the layer's authored base level (`0.0 dB` on Master). |
| **M (Mute)** | Silences the layer. |
| **S (Solo)** | Auditions one or more layers exclusively. |
| **Take selector (`T1`, `T2`, …)** | Shown when a layer has alternate takes; pins the selected take. |

## Versions and shared cues

Use your browser’s Back and Forward controls to revisit cues and versions. In the desktop app, `Alt+←` and `Alt+→` step through the last 50 visited cues and restore the selected version of each.

- The **version selector** shows inline pills for 2–8 versions, or a compact trigger (`#1 / 44 · 3:19 · 11L+ · 75 BPM`) for more. Step with `◀` / `▶` or `[` / `]`.
- **Versions** and **Shared** open their tabs in the docked right-hand pane. Press `Esc` to close it.

### Browse versions in a cue

Open **This cue** (or click the `#1 / 10` trigger in this example) to list every recovered arrangement. A `+` suffix on the layer count (`11L+`) indicates alternate takes.

![The This cue pane lists ten versions of Glaciem · Combat · FPS/Flight · Generic, with durations, layer counts, tempo and filters](images/library-versions-pane.png)

Cues with more than 8 versions expose pane controls:

- **Search:** Jump by version number (`12` or `#12` + `Enter`) or filter by marker text, soundbank name, or segment ID.
- **Filters and sort:** Filter by soundbank, layer count (`Multi (2+)`, `Single`, `Alt takes`), or duration (`< 0:30`, `0:30 – 2:00`, `> 2:00`). Sort by `Order #`, `Longest`, `Shortest`, `Most layers`, or `Tempo`.

### Find other cues sharing audio

Click **Shared** (`Shared 10`, etc.) to open **Other cues**. Each row shows stem overlap as **Exact** or a fraction (`12/14`, `10/14`), grouping multi-version matches into expandable rows. Click any match to open it. Use browser Back or the desktop app’s `Alt+←` shortcut to return.

![The Other cues pane lists 23 cues sharing audio with Vanduul · Combat, including exact matches in Glaciem and Keeger](images/library-shared-cues.png)

## Timeline & Clips

Expand **Timeline & Clips** below the mixer to inspect clip placement across layers:

- **Click a lane** to seek; hover a clip bar for recording ID, start time, and duration.
- **Audition (`▷`):** Plays the decoded recording in isolation.
- **Loop (`↻`):** Shown for recordings with embedded loop points; auditions the loop region continuously.
- **Download (`↓`):** Opens the export dialog for that recording.

## Download mixes and recordings

Click **↓ Export track** in the transport bar to render the active cue version, or `↓` on a **Timeline & Clips** row to export a single recording.

![Export dialog for Nyx System · FPS/Flight · Vanduul · Combat with a stereo WAV mix selected](images/download-dialog.png)

Mixed renders output a 48 kHz stereo pass reflecting the current fader levels, **Game state** values, takes, mutes, and solos. Recordings with more than two channels (5.1, 7.1.4) are folded to stereo the way Wwise folds them, in playback as in renders: the LFE channel is dropped, and the other channels are added to the left and right at Wwise's downmix gains. Single-recording downloads keep native format and channel count with the original mix; compressed presets downmix multichannel sources to stereo.

| Format | Details |
| --- | --- |
| **Original WAV / OGG** | Available for single recordings and unmodified single-file cues. Saves decoded PCM WAV, or a standalone Ogg file as it is. |
| **WAV mix · stereo** | 32-bit float PCM WAV at 48 kHz. |
| **MP3 · 128 / 192 / 320 kbps** | Stereo MP3 encoded locally via the bundled FFmpeg WebAssembly worker. |
| **Ogg Vorbis · quality 4 / 7** | Stereo Ogg Vorbis encoded locally. |
| **Ogg Opus · 96 / 160 kbps** | Stereo Ogg Opus encoded locally. |

## Keyboard shortcuts

These work anywhere on the Library page, as in a media player. A focused control keeps the keys it uses itself: the search box and drop-downs keep every key, sliders and other option groups keep the arrow keys, and buttons keep `Space` and `Enter`.

| Shortcut | Action |
| --- | --- |
| `Space` | Play/pause (or stop an active recording audition or embedded loop) |
| `Enter` / double-click a track | Play the selected cue from `0:00` |
| `↑` / `↓` | Select the track above / below in the list (it plays from `0:00` if something was playing) |
| `←` / `→` | Previous / next version of the selected cue; nothing when it has one version |
| `[` / `]` | Previous / next version in the active cue (also where the layout types them with `AltGr` or `Option`) |
| `Alt+←` / `Alt+→` (desktop app) | Revisit the previous or next cue at its selected version |
| `Ctrl+B` (`Cmd+B`) | Toggle track list sidebar |
| `Esc` | Clear active Versions pane search, or close the pane |
| `←` / `→` (on sidebar divider) | Resize sidebar width in 16 px steps |
