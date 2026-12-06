# Music Logic mode

Music Logic plays Star Citizen's music according to the game's own Wwise rules and records the session as an interactive audio log. Set up a star system, mission, location, and combat state, then listen as the player resolves switch paths, plays gapless playlists, fires in-music events, runs silent logic timers, and performs authored transitions.

> Music Logic requires audio playback and game state data. In desktop mode, open a version backed by a local Star Citizen installation (`Audio`). In browser mode, use a catalog exported with the current extractor.

## Start a Music Logic session

You can begin in either of two ways:

- **Configure conditions directly:** Switch to **Music Logic** in the header, choose your starting conditions under **Game Inputs**, and click **Begin**.
- **Launch from Library mode:** Open any eligible cue in [Library mode](library.md) — such as **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1** — adjust its **Game state** sliders or takes if desired, and click **Play in Music Logic**. The player opens Music Logic with the cue's switch path, active takes, and current game state preloaded.

### Example: setting up TSG in Game Inputs

To configure the TSG infiltration scenario manually in **Game Inputs**:

1. Set **Master** to `PU` and **System Or Shared** to `Star Systems`.
2. Set **Star System** to `Nyx System`, **Ingame Mission** to `Mission Active`, and **Nyx Missions** to `TSG`.
3. Choose **Nyx TSG Progress** (`TSG 5 Infiltrate`), **Nyx TSG Locations** (`Internal`), **Combat Intensity** (`Ambient`), and **Global State** (`FPS`).
4. Choose how the player behaves when a track reaches its decision point under **If I don't pick**, then click **Begin**.

![Music Logic Game Inputs configured for Nyx System, Mission Active, TSG, TSG 5 Infiltrate, Internal, Ambient, and FPS before pressing Begin](images/music-logic-setup.png)

### Game Inputs controls

- **If I don't pick:**
  - **Carry on** preselects continuing the playlist (or **Finish** when the playlist would repeat the same piece and the track has a tail past its exit cue), so playback progresses automatically if you leave it alone.
  - **Hold** selects nothing; the current piece repeats at its exit boundary until you choose an option or change a game input.
- **Start event dropdown:** Appears when the catalog contains multiple global music start events.
- **Relevant vs. unused conditions:** **Game Inputs** displays the switches, states, and game parameters used by the current music and active silent logic controllers. Click **Show unused (N)** to inspect or pre-set conditions outside the active branch.
- **Parameter sliders:** Adjust parameters such as **FPS Intensity**, **Enemies In Combat**, **Gamemix Sidechain**, **UI Effect**, and **Conversation Effect** in real time. Double-click a slider to return it to its default value.

Raising a parameter such as **FPS Intensity** or **Enemies In Combat** affects both layer volumes and Star Citizen's silent logic timers. Those timers advance through stages and set states such as **Combat Intensity** after their authored delay, which in turn triggers music transitions on schedule.

## Follow and steer the audio log

As playback runs, each piece played is added to the top of the log (newest first).

![Active Music Logic session launched from TSG Solo transitioning from Ambient/Combat 1 into Combat 2/Combat 3 after raising Combat Intensity, showing the FADING OUT tag, 14/14 layers, numbered options, exit cue markers, and timestamped input and transition history](images/music-logic-session.png)

### Reading a log entry

Each entry card shows the exact state of that segment in the session:

- **Header:** Entry number (`1`, `2`, …), track name, resolved Wwise switch path (for example, `PU › Star Systems › Nyx System › Cutscene Inactive › Mission Active › TSG Solo › Combat 2 › FPS`), and active layer count (`14/14 layers`).
- **Status tags:** `holding` appears when **Hold** mode is repeating the track; `FADING OUT` appears on a previous entry while its authored fade-out overlaps the newly entered piece.
- **Entry seek bar and cue markers:** Scrub within that piece. Vertical markers show the authored **Entry cue** and **Exit cue** positions where transitions align.
- **Predicted next track banner:** Appears above the current entry whenever the next transition target is resolved.
- **Timestamped history:** Lists every input change you made (`0:02.1 You set · Combat Intensity Combat 1 → Combat 2`), every manual branch choice, every game-timer decision, and every scheduled transition with its sync point (`Next Bar at 0:05.2`, `Exit Marker`, etc.).

### Choose what happens next

Below each entry’s seek bar, the first nine buttons have keyboard shortcuts. All buttons can be clicked.

- **Playlist continuation** (such as **Play it again** or the next playlist item).
- **Finish**, offered whenever the piece extends beyond its exit cue; picking **Finish** plays the ending out to silence and stops.
- **Local configurations** come from the current music tree. Recognized mode, system and mission selectors keep the choices inside the active branch. A matching music setup event can supply companion settings such as a mission beat. Hover over a choice for the destination and companion settings.
- **Listening history** uses segment IDs in the session through this entry. Unheard destinations appear first, followed by playlists mixing heard and unheard music. Previously offered choices stay available. Within each history tier, distinct playlists appear before alternate configurations for the same playlist.

Click an option or press keys `1` through `9` to pick what follows the current entry. The chosen transition takes effect when the current piece reaches its authored exit point with its authored fades and transition segments. You can change your pick at any time before playback moves on; picking after a transition is already queued switches right away. Changing a dropdown or slider in **Game Inputs** during playback also keeps the log intact and schedules any transition the game's rules require (for example, switching **Combat Intensity** from `Combat 1` to `Combat 2` on TSG Solo schedules a `Next Bar` transition into **Combat 2/Combat 3**).

## Seek, replay, and branch

Music Logic keeps two synchronized seek bars:

- **Top transport seek bar:** Spans the entire recorded session (`#2 of 2`, total log duration).
- **Per-entry seek bar:** Spans a single entry in the log.

Seeking back into an earlier entry restarts playback from that timestamp and replays the recorded log: **Game Inputs** updates to show the recorded values at the playhead (even while paused), and your previously recorded choices and timed changes play back on schedule.

To explore an alternate path from any earlier point:

- **Pick a different option** on an earlier entry, or **change a Game Input** while the playhead sits inside an earlier entry. The player removes the entries and recorded input changes that followed that point and continues live from your new decision.
- **Switch to Library mode** at any time to pause Music Logic while preserving its log, controller timers, and pending transitions. Return to **Music Logic** and press **Play** to resume.

## Save, load, and download logs

The transport actions at the top right manage the session log:

| Action | Behavior |
| --- | --- |
| **Reset** | Clears the log and returns to the initial **Game Inputs** setup. |
| **Save Log** | Writes the session entries, choices, timed input changes, and controller checkpoints to `Music Logic log.json`. |
| **Load Log** | Opens a saved `.json` log against the matching catalog and pauses at the first entry. Seek to any entry before pressing **Play**. |
| **↓ Download** | Renders the entire log as a single 48 kHz stereo mix in the same formats as Library mode (WAV, MP3 128/192/320 kbps, Ogg Vorbis quality 4/7, or Ogg Opus 96/160 kbps). |

While a piece plays, the player pre-decodes the first segment of every offered option one recording at a time so transitions start immediately when chosen. It retains up to 1.5 GB of decoded audio in memory for lookahead (or 0.5 GB when the environment reports less than 8 GB of device memory).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Begin, play, or pause Music Logic playback |
| `1`–`9` | Select the corresponding next-track option on the current entry |

## Playback scope and limits

Music Logic follows the game's music switch containers, playlists, transition rules, entry/exit cues, in-music events, and silent controller timers. Keep these boundaries in mind:

- **Unplayed audio features:** Stingers, Wwise seek actions, sound effects outside the music hierarchy, filters, pitch/speed changes, bus processing, and effects are omitted.
- **Switch tracks:** A switch track retains the take it started with until its piece ends.
- **Transition edge cases:** Transitions authored to enter at the source's last exit time start at the target's entry cue instead. A jump to a playlist item absent from the catalog restarts that playlist from the top.
- **Older saved logs:** Current logs save controller checkpoints (playlists, timers, delayed cues, and transition boundaries) so seeking or branching restores schedules relative to the playhead. Logs saved before checkpoints restart silent timers from each entry's starting game state; logs saved before timed input recording use each entry's starting values.
- **Log downloads:** **↓ Download** renders each piece using the game state it started with; mid-piece parameter or state changes are excluded from offline log renders.
