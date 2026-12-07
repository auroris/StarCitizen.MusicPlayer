# Library mode

Browse music cues in a Star Citizen build, audition Wwise game-state mixing, build and save custom mixes, inspect alternate versions and shared stems, and export audio.

![The player running Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 in Original mode, with Game state sliders, 14-layer mixer and timeline visible](images/player.png)

## Browse and filter the library

The left sidebar lists playable cues indexed from the active build. Selecting a cue opens its default arrangement; clicking the active cue restarts playback from `0:00`.

In the web player, copy the address bar to share the selected song and variation. Songs in the newest published snapshot have readable `/song/` URLs with Discord previews. Other builds can share local-only selections using hash links. Recipients open an archive or snapshot to browse the linked variation.

- **Search tracks:** Filters by cue name and location tags (for example, `TSG`).
- **Location dropdown:** Filters by star system, planet, mission group, or shared category derived from event aliases and switch values. Choosing **SC Music** lists full recordings ≥ 1 minute long whose indexed clips cover under 50% of the source (overlapping excerpts count once), showing a referencing cue, searchable recording ID, used/full duration, and a **Play** button for full-length playback.
- **Badges:** `Nv` (distinct segment versions), `★N` (saved mixes), `New cue` and `+N rec` (additions relative to the active [comparison baseline](versions-and-extraction.md#compare-game-builds)).
- **Sidebar layout:** Drag the divider (or focus it and press `←` / `→`) to resize; collapse with `◂` or `Ctrl+B` and restore via **▸ Tracks** in the transport bar.

### How cues are named

Direct Wwise event cues keep their event name. Switch-driven cues inside the global music hierarchy take their switch path (for example, **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**). Events resolving to the same playback structure collapse into one entry with merged location tags. Unnamed music segments are included; silent Wwise timer objects used purely for game logic are omitted.

## Playback and transport

- **Play / Pause (`Space`):** Starts or pauses playback. Switches to **■ Stop part** or **■ Stop loop** while auditioning an individual recording or embedded loop.
- **Stop (`■`):** Stops playback and resets the playhead to `0:00`.
- **Seek slider:** Scrubs the active arrangement or auditioned recording.
- **↓ Download:** Opens the [export dialog](#download-mixes-and-recordings) for the active arrangement.
- **Media keys:** `Play`, `Pause`, `Stop`, `Previous Track`, and `Next Track` integrate with the OS media session; track keys step between cue versions.

Switching versions while playing starts the new version immediately; switching while paused cues it at `0:00`.

## Game state controls

When Wwise states or RTPC parameters affect the open cue, the **Game state** panel appears above the mixer. Cues initialize with the game's baseline states plus the switch values on the cue's path.

- **Parameter sliders** (such as **SC Music FPS Intensity**, `0`–`10000` on **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1**) evaluate Wwise volume curves immediately. Double-click a slider to restore its default; click **Reset** to restore every state and parameter to the cue's starting values.
- **State dropdowns** (such as **MUS SC TSG Beats** on **Nyx System · TSG · TSG 1 Arrive**) transition at the group's authored sync point (immediate, next beat, next bar, or grid line) over its authored fade duration. State changes that swap a layer's recording restart playback at the same playhead with the new take.
- **Silence indicator:** When active values silence some or all layers, the **Game state** header reports the silent layer count.
- **Play in Music Logic:** Appears for cues reachable from the global music hierarchy. Switches to [Music Logic mode](music-logic.md) and starts a log from the current game state at the point where the music system reaches the selected version.

> **Playback scope:** **Original** reconstructs authored clips, static voice levels, inherited gain, clip volume and fade curves, and clip looping past source length. Filters, pitch/speed modulation, bus processing, and effects are omitted, so tone can differ from in-game output.

## Mixing desk and custom mixes

Each segment layer renders as a channel strip (`L1`, `L2`, …) beside a stereo **Master** strip with L/R meters and a **CLIP** indicator.

![Library mode playing Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 in Custom mode with SC Music FPS Intensity raised to 7500, L1 boosted to +3.0 dB, L4 muted, and the High intensity saved mix active](images/library-custom-mix.png)

### Original and Custom modes

- **Original:** Tracks the authored Wwise mix and live **Game state** values in real time.
- **Custom:** Activates when you move a fader, toggle Mute/Solo, or pick an alternate take. A new Custom mix seeds from the current Original layer levels (including inherited and game-state gain) while keeping authored clip fades. Each strip displays its manual fader level and **Effective** pre-Master gain (`−∞ dB` when muted).
- Toggle **Original** / **Custom** without losing playhead position; click **Reset** in the mix bar to discard edits and return to **Original**.

### Channel strip controls

| Control | Action |
| --- | --- |
| **Gain fader** (`-96.0 dB` to `+12.0 dB`, `0.5 dB` steps) | Adjusts layer or Master gain; snaps to `0.0 dB` within `±1 dB`. |
| **Right-click fader** | Sets gain to `0.0 dB`. |
| **Double-click fader** or **click dB readout** | Restores the layer's authored base level (`0.0 dB` on Master). |
| **M (Mute)** | Silences the layer in **Custom** mode (persisted in saved mixes). |
| **S (Solo)** | Auditions one or more layers exclusively (excluded from saved mixes). |
| **Take selector (`T1`, `T2`, …)** | Shown when a layer has alternate takes; pins the selected take in **Custom** mode. |

### Save, update, and repair mixes

Saved mixes persist the base segment, takes, layer levels, mutes, and Master gain in local IndexedDB (separate per desktop profile and browser origin).

- **Save / Save as:** Click **+ Save mix** (or **+ Save as…** when a saved mix is active) in **Custom** mode.
- **Load:** Click a mix chip. On multi-version cues, chips targeting another version display its index (for example, `(#2)`) and switch to it.
- **Update / rename / delete:** Click **Update** on an edited mix (`Custom •`) to overwrite it, `✎` to rename, or `✕` twice within 3 seconds (`Sure?`) to delete.
- **Repair across builds:** If a game update removes a referenced cue, segment, layer, or take, the mix bar shows **⚠ N unlinked** and a repair banner. Select a replacement segment and click **Rebase onto current segment**, remap missing layers, or reset missing takes, then **Update** or **+ Save as…**.

## Versions and shared cues

The variation bar below the mix bar navigates cue versions and history:

- **History (`←` / `→`):** Steps through the last 50 visited cues and versions (`Alt+←` / `Alt+→`).
- **Version selector:** Shows inline pills for 2–8 versions, or a compact trigger (`#1 / 44 · 3:19 · 11L+ · 75 BPM`) for more. Step with `◀` / `▶` or `[` / `]`, or jump randomly with **Shuffle**.
- **Versions / Shared:** Toggles the docked right-hand pane (`Esc` closes).

### Browse versions in a cue

Open **This cue** (or click the `#1 / 44` trigger) to list every recovered arrangement. A `+` suffix on the layer count (`11L+`) indicates alternate takes.

![Nyx System · TSG with the docked This cue versions pane open, showing 44 versions, filter and sort controls, navigation history, and an alternate take selector on L5](images/library-versions-pane.png)

Cues with more than 8 versions expose pane controls:

- **Search:** Jump by version number (`12` or `#12` + `Enter`) or filter by marker text, soundbank name, or segment ID.
- **Filters and sort:** Filter by soundbank, layer count (`Multi (2+)`, `Single`, `Alt takes`), duration (`< 0:30`, `0:30 – 2:00`, `> 2:00`), or **★ Mixed** (saved mixes or unsaved edits). Sort by `Order #`, `Longest`, `Shortest`, `Most layers`, or `Tempo`.
- **Locate #N:** Scrolls to the active version.

### Find other cues sharing audio

Click **Shared** (`Shared 10`, etc.) to open **Other cues**. Each row shows stem overlap as **Exact** or a fraction (`12/14`, `10/14`), grouping multi-version matches into expandable rows. Click any match to open it; press `Alt+←` to return.

![Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 with the docked Other cues pane listing 10 TSG cues that share stems, marked as Exact or partial overlap](images/library-shared-cues.png)

## Timeline & Clips

Expand **Timeline & Clips** below the mixer to inspect clip placement across layers:

- **Click a lane** to seek; hover a clip bar for recording ID, start time, and duration.
- **Audition (`▷`):** Plays the decoded recording in isolation.
- **Loop (`↻`):** Shown for recordings with embedded loop points; auditions the loop region continuously.
- **Download (`↓`):** Opens the export dialog for that recording.

## Download mixes and recordings

Click **↓ Download** in the transport bar to render the active cue version, or `↓` on a **Timeline & Clips** row to export a single recording.

![Download dialog for Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1 showing format selection](images/download-dialog.png)

Mixed renders output a 48 kHz stereo pass reflecting the active mode (**Original** or **Custom**), **Game state** values, takes, mutes, and solos. Single-recording downloads keep native format and channel count under **Original**; compressed presets downmix multichannel sources to stereo.

| Format | Details |
| --- | --- |
| **Original WAV / OGG / FLAC** | Available for single recordings and unmodified single-file cues. Saves decoded PCM WAV (or standalone Ogg) when reading `Data.p4k` directly, and exported FLAC, WAV, or Ogg from the local catalog server. |
| **WAV mix · stereo** | 32-bit float PCM WAV at 48 kHz. |
| **MP3 · 128 / 192 / 320 kbps** | Stereo MP3 encoded locally via the bundled FFmpeg WebAssembly worker. |
| **Ogg Vorbis · quality 4 / 7** | Stereo Ogg Vorbis encoded locally. |
| **Ogg Opus · 96 / 160 kbps** | Stereo Ogg Opus encoded locally. |

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Play/pause (or stop an active recording audition or embedded loop) |
| `[` / `]` | Previous / next version in the active cue |
| `Alt+←` / `Alt+→` | Back / forward in cue and version history |
| `Ctrl+B` (`Cmd+B`) | Toggle track list sidebar |
| `Esc` | Clear active Versions pane search, or close the pane |
| `←` / `→` (on sidebar divider) | Resize sidebar width in 16 px steps |
