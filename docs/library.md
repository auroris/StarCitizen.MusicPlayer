# Library mode

Browse the music in a Star Citizen build, hear how game states and parameters balance its layers, build custom mixes, inspect alternate versions and shared stems, and export audio.

![The player running Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 in Original mode, with Game state sliders, 14-layer mixer and timeline visible](images/player.png)

## Browse and filter the library

The track list on the left indexes playable music cues from the open game build.

- **Search tracks** filters cues by cue name and location tags. Type `TSG` to list all TSG cues in a build that includes Nyx.
- **Location dropdown** narrows the list to a star system, planet, mission group, or shared category discovered from event aliases and switch values.
- **Cue badges** summarize cue properties at a glance:
  - `Nv`: number of distinct segment versions inside the cue (for example, `44v` on **Nyx System · TSG**).
  - `★N`: number of mixes you have saved for that cue.
  - `New cue` and `+N rec`: additions relative to a comparison baseline ([Comparing game builds](versions-and-extraction.md#compare-game-builds)).
- **Resize or collapse the sidebar** by dragging the vertical divider (or pressing `←` / `→` while the divider is focused) and collapsing with `◂` or `Ctrl+B`. When collapsed, select **▸ Tracks** in the transport bar to restore it.

Select a track to open its default playable arrangement. Clicking an already-selected track restarts it from the beginning.

Choose **SC Music** in the location dropdown to browse full recordings at least one minute long whose indexed music clips use less than 50% of the source. Overlapping excerpts count once. Each row shows a cue using the recording, its searchable recording ID, and the used and full durations. Press **Play** to hear the whole recording from the beginning.

### How cues are named

An entry triggered directly by a Wwise event keeps that event's name. Most in-game music sits inside a single global hierarchy steered by switches, so the Library names those cues from the switch path that leads to them — for example, **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**. Events that resolve to the same playback structure share a single Library entry, and their location tags merge under the location dropdown. Unnamed music segments also appear in the list. Silent Wwise timer objects used purely for game logic are omitted from the Library.

## Playback and transport

The transport bar at the top of the desk controls the active arrangement:

- **Play / Pause** (`Space`) starts or pauses playback. While playing a standalone recording audition or embedded loop from the timeline, the button becomes **■ Stop part** or **■ Stop loop**.
- **Stop** (`■`) halts playback and resets the playhead to `0:00`.
- **Seek slider** scrubs to any time in the arrangement (or the active auditioned recording).
- **↓ Download** opens the export dialog for the current arrangement ([Download mixes and recordings](#download-mixes-and-recordings)).
- **System media keys** (`Play`, `Pause`, `Stop`, `Previous Track`, `Next Track`) control playback and step between versions through the OS media session.

Switching versions while playing starts the newly chosen version from the beginning. Switching versions while paused cues the new version ready to play.

## Game state controls

In Wwise, a music cue's mix changes continuously as the game updates states (such as combat intensity or mission beats) and game parameters (such as FPS intensity or sidechain ducking). Whenever states or parameters affect the open cue, the **Game state** panel appears above the mixing desk.

1. Search for `TSG Solo` and select **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**.
2. Press **Play**. The player starts with the game's initial baseline states plus the switch values that lead to this cue, so combat layers wired to that path are active.
3. Move the **SC Music FPS Intensity** slider (`0` to `10000`) while listening. Layers driven by that parameter follow their Wwise volume curves immediately.
4. Double-click any parameter slider to restore its game default, or click **Reset** to return every state and parameter to the cue's starting point.

State dropdowns (such as **MUS SC TSG Beats** on **Nyx System · TSG · TSG 1 Arrive**) transition at each group's authored sync point (immediate, next beat, next bar, or grid line) over its authored fade duration. When a layer switches recordings in response to a state change, playback restarts at the same playhead position with the new take. If the current values silence some or all layers, a status note in the **Game state** header reports how many layers are silent.

For cues reachable from the game's global music hierarchy, **Play in Music Logic** appears in the **Game state** header. Selecting it switches to [Music Logic mode](music-logic.md) and starts a new log from the current game state, beginning where the game's music would reach the selected version.

> **Playback scope:** **Original** reconstructs authored clips, static voice levels, inherited gain, clip volume and fade envelopes (including curve shapes), and clip looping when a clip stretches past its recording length. Filters, pitch and playback-speed changes, bus processing, and audio effects are excluded, so the in-game mix can differ in tone.

## Mixing desk and custom mixes

Each layer in the open segment gets a vertical channel strip (`L1`, `L2`, …) beside a stereo **Master** strip with left/right meters and a **CLIP** indicator.

![Library mode playing Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 in Custom mode with SC Music FPS Intensity raised to 7500, L1 boosted to +3.0 dB, L4 muted, and the High intensity saved mix active](images/library-custom-mix.png)

### Original and Custom modes

- **Original** follows the authored Wwise mix and live **Game state** values. Layer faders and readouts reflect the current effective level in real time.
- **Custom** activates automatically as soon as you move a fader, toggle Mute or Solo, or pick an alternate take. Each layer strip displays both its manual fader level and an **Effective** readout showing the combined layer gain before Master volume (or `−∞ dB` when muted).
- Switch between **Original** and **Custom** at the current playback position. Click **Reset** in the mix bar to discard custom edits and return to **Original**.

### Channel strip controls

| Control | Action |
| --- | --- |
| **Gain fader** (`-96.0 dB` to `+12.0 dB`, `0.5 dB` steps) | Drag to adjust layer or Master gain. Dragging within `±1 dB` of `0.0 dB` snaps to `0.0 dB`. |
| **Right-click fader** | Set the fader directly to `0.0 dB`. |
| **Double-click fader** or **click dB readout** | Restore the layer's authored base level (or `0.0 dB` on Master). |
| **M (Mute)** | Silence the layer in **Custom** mode. Saved with mixes. |
| **S (Solo)** | Audition one or more layers exclusively. Multiple solos can be active at once. Solo is audition-only and stays out of saved mixes. |
| **Take selector (`T1`, `T2`, …)** | Appears in the strip header when a layer has alternate takes (such as `L5` on **Nyx System · TSG**). Choosing a take pins it in **Custom** mode. |

### Save, update, and repair mixes

1. Adjust faders, mutes, or takes in **Custom** mode, then click **+ Save mix** (or **+ Save as…** when a saved mix is already loaded).
2. Enter a name (for example, `High intensity`) and select **Save**.

Saved mixes store the base segment, chosen takes, layer levels, mutes, and Master gain in a local IndexedDB database. Desktop and browser profiles maintain separate collections.

- **Load a mix:** Click its chip in the mix bar. When a cue has multiple versions, chips targeting another version show its number (such as `(#2)`) and switch directly to that version.
- **Update a mix:** After editing a loaded mix (`Custom •`), click **Update** inside its chip to overwrite the saved preset.
- **Rename or delete:** Click `✎` inside the active chip to rename it, or click `✕` twice within 3 seconds (`Sure?`) to delete it permanently.
- **Repair across game builds:** When a game update removes a cue, segment, layer, or take referenced by a saved mix, the mix bar shows an **⚠ N unlinked** chip and a repair banner. Select a replacement segment and click **Rebase onto current segment**, reassign missing layers to current layers, or reset missing takes, then **Update** or **+ Save as…** to store the repaired mix.

## Versions and shared cues

Below the mix bar sits the variation bar:

- **History buttons (`←` / `→`)** step backward and forward through recently visited cues and versions (`Alt+←` / `Alt+→`, up to 50 entries).
- **Version selector**: Cues with 2 to 8 versions show numbered pills inline; cues with more than 8 versions show a compact trigger such as `#1 / 44 · 3:19 · 11L+ · 75 BPM`. Step through versions with `◀` / `▶` or `[` and `]`, or click **Shuffle** to jump to a random version.
- **Versions / Shared buttons** toggle the docked right-hand pane (`Esc` to close).

### Browse versions in a cue

Open the **This cue** tab (or click the `#1 / 44` trigger on **Nyx System · TSG**) to inspect every recovered arrangement in the cue.

![Nyx System · TSG with the docked This cue versions pane open, showing 44 versions, filter and sort controls, navigation history, and an alternate take selector on L5](images/library-versions-pane.png)

When a cue has more than 8 versions, the pane exposes search and filter controls:

- **Search box:** Type a version number (such as `12` or `#12`) and press `Enter` to jump straight to it, or filter by marker text, soundbank name, or segment ID.
- **Filters and sort:** Filter by soundbank (when versions span multiple banks), layer count (`Multi (2+)`, `Single`, `Alt takes`), duration (`< 0:30`, `0:30 – 2:00`, `> 2:00`), or **★ Mixed** (versions with saved mixes or draft edits). Sort by order (`Order #`), `Longest`, `Shortest`, `Most layers`, or `Tempo`.
- **Locate #N** scrolls the list straight to the currently active version.
- Layers with alternate takes show a `+` after the layer count (such as `11L+`).

### Find other cues sharing audio

Click **Shared** (showing the count of matching cues, such as `Shared 10` on **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**) to open the **Other cues** tab.

![Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 with the docked Other cues pane listing 10 TSG cues that share stems, marked as Exact or partial overlap](images/library-shared-cues.png)

Each entry reports how many stems it shares with the open version — either **Exact** (every stem matches) or a fraction such as `12/14` or `10/14`. Cues with multiple matching versions group into expandable rows. Click any matching cue or version to open it directly, then press `Alt+←` to return.

## Timeline & Clips

Expand **Timeline & Clips** below the mixing desk to view the horizontal arrangement of clips across every layer.

- **Click anywhere on a lane** to seek the arrangement to that position. Hover over a clip bar to inspect its recording ID, start time, and length.
- **Audition (`▷`)** plays the individual decoded recording in isolation.
- **Loop (`↻`)** appears for recordings that contain embedded loop markers and auditions the embedded loop region continuously.
- **Download (`↓`)** opens the download dialog for that single recording.

## Download mixes and recordings

Click **↓ Download** in the transport bar to render the open cue version, or click `↓` on a row under **Timeline & Clips** to export a single recording.

![Download dialog for Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 showing format selection](images/download-dialog.png)

Mixed downloads render one 48 kHz stereo pass reflecting the active mode (**Original** or **Custom**), **Game state** values, selected takes, mutes, and solos. Individual recording downloads preserve the original decoded format and channel count when **Original** is selected; compressed formats downmix multichannel recordings to stereo.

| Format option | Details |
| --- | --- |
| **Original WAV / OGG / FLAC** | Available when downloading an individual recording or an unmodified single-file cue. Saves WAV (or Ogg for standalone jukebox tracks) in desktop mode, and FLAC, WAV, or Ogg in browser mode. |
| **WAV mix · stereo** | 32-bit float PCM WAV at 48 kHz. |
| **MP3 · 128 / 192 / 320 kbps** | Stereo MP3 encoded locally via the bundled FFmpeg WebAssembly worker. |
| **Ogg Vorbis · quality 4 / 7** | Stereo Ogg Vorbis encoded locally. |
| **Ogg Opus · 96 / 160 kbps** | Stereo Ogg Opus encoded locally. |

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause (or stop an active recording audition or embedded loop) |
| `[` / `]` | Select the previous or next version in the current cue |
| `Alt+←` / `Alt+→` | Navigate back or forward through cue and version history |
| `Ctrl+B` (`Cmd+B`) | Collapse or expand the track list sidebar |
| `Esc` | Close the docked Versions pane (or clear an active pane search box first) |
| `←` / `→` (on sidebar divider) | Resize the track list width in 16 px steps |
