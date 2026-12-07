# Music Logic mode

Music Logic plays Star Citizen's music according to the game's own Wwise rules and records the session as an interactive audio log. Set up a star system, mission, location, and combat state, then listen as the player resolves switch paths, plays gapless playlists, fires in-music events, runs silent logic timers, and performs authored transitions.

> Music Logic requires audio playback and game state data. In desktop mode, open a version backed by a local Star Citizen installation (`Audio`). In browser mode, use a catalog exported with the current extractor.

## Start a Music Logic session

You can begin in either of two ways:

- **Configure conditions directly:** Switch to **Music Logic** in the header, choose your starting conditions under **Game Inputs**, and click **Begin**.
- **Launch from Library mode:** Open any eligible cue in [Library mode](library.md) — such as **Nyx System · TSG Solo · FPS/EVA · Ambient/Combat 1** — adjust its **Game state** sliders if desired, and click **Play in Music Logic**. The player sets up the cue's switch path and the current game state, simulates the game forward from its start event to where the chosen piece comes up, and starts playback there (the piece's pre-entry included). If the piece never comes up under those inputs, playback starts from the top and the log says so. Takes are drawn by the music system as the game would draw them; the takes picked in the Library are not carried over.

Either way, the values you start with describe the situation you want to hear, so they hold through the game's own start-up logic. The start event's delayed actions and the silent controllers' opening cues put the music where a game begins (for example, they set **Combat Intensity** to `Ambient`); each value of yours they change is set again at once, and the entry's history shows it as **Kept start setting**. Where start-up would move the music before that can happen, it is left to finish unheard, your values are set again, and playback begins where they are first heard. After start-up the game's logic acts on the inputs as it would in game.

### Example: setting up TSG in Game Inputs

To configure the TSG infiltration scenario manually in **Game Inputs**:

1. Set **Master** to `PU` and **System Or Shared** to `Star Systems`.
2. Set **Star System** to `Nyx System`, **Ingame Mission** to `Mission Active`, and **Nyx Missions** to `TSG`.
3. Choose **Nyx TSG Progress** (`TSG 5 Infiltrate`), **Nyx TSG Locations** (`Internal`), **Combat Intensity** (`Ambient`), and **Global State** (`FPS`).
4. Click **Begin**.

![Music Logic before Begin: Game Inputs set to PU, Star Systems, Nyx System, Cutscene Inactive, Mission Active, TSG, TSG 5 Infiltrate, Internal, Ambient, FPS and Global, with If I don't pick on Continue and the parameter sliders at their defaults](images/music-logic-setup.png)

### Game Inputs controls

- **Changes apply** (shown once the music has started) sets when a change you make under **Game Inputs** takes effect:
  - **At once** changes the input now. The music then moves when its transition allows.
  - **Next beat** and **Next bar** hold the change back and time it so it is heard on the next beat or bar line of the piece playing. A transition that would otherwise cut in at once lands on that line instead.
  - **Last decision point** lets the piece play on and makes the change just in time for its last decision point.

  A change held back shows its new value under **Game Inputs** in amber with a dashed outline until it is made, and a marker on the seek bar shows where it will be heard. Further changes made while one is waiting join it and are made together. A change whose transition waits that long anyway (for example one that leaves at the exit cue) is made at once, and a change that only alters the mix is made on the point itself. Seeking or picking an option drops a change that is still waiting.
- **Start event dropdown:** Appears when the catalog contains multiple global music start events.
- **Relevant vs. unused conditions:** **Game Inputs** displays the switches, states, and game parameters used by the current music and active silent logic controllers. Click **Show unused (N)** to inspect or pre-set conditions outside the active branch.
- **Silence warning:** As in the Library, a note beside the **Game Inputs** title says when the current values silence the piece at the playhead (`The game silences this piece at these values.`) or some of its layers (`2 of 5 layers silent at these values`). Before the start it is about the first piece the set-up leads to, and it counts changes that are still being held back.
- **Parameter sliders:** Adjust parameters such as **FPS Intensity**, **Enemies In Combat**, **Gamemix Sidechain**, **UI Effect**, and **Conversation Effect** in real time. Double-click a slider to return it to its default value.

Raising a parameter such as **FPS Intensity** or **Enemies In Combat** affects both layer volumes and Star Citizen's silent logic timers. Those timers advance through stages and set states such as **Combat Intensity** after their authored delay, which in turn triggers music transitions on schedule.

## Follow and steer the audio log

As playback runs, each piece played is added to the top of the log (newest first).

![A Music Logic session started with Play in Music Logic on TSG Solo · FPS/EVA · Ambient/Combat 1: raising Combat Intensity to Combat 2 at 0:05.0 led on the next bar into Combat 2/Combat 3, now entry 2 with Continue, Finish and Where next · 17 on its row and the predicted next track above it; entry 1 below is FADING OUT, both show 14/14 layers, their seek bars carry the decision points and exit cue, and entry 1 lists its timestamped history, from Your start setting kept to the Next Bar transition](images/music-logic-session.png)

### Reading a log entry

Each entry card shows the exact state of that segment in the session:

- **Header:** Entry number (`1`, `2`, …), track name, resolved Wwise switch path (for example, `PU › Star Systems › Nyx System › Cutscene Inactive › Mission Active › TSG Solo › Combat 2 › FPS`), and active layer count (`14/14 layers`).
- **Open in Library:** On pieces the Library lists, opens that piece in [Library mode](library.md) with the game state it had at that point of the log, pausing Music Logic. It is the way back from **Play in Music Logic**. The game's silent rest pieces have no Library entry and no button.
- **Status tag:** `FADING OUT` appears on a previous entry while its authored fade-out overlaps the newly entered piece.
- **Entry seek bar and cue markers:** Scrub within that piece. The blue marker is the **entry cue**, where the piece's main body starts; what comes before it is lead-in played over the end of the previous piece. The yellow marker is the **exit cue**, where the next piece comes in; what follows it is the tail or outro.
- **Decision points:** The smaller yellow ticks between the two cues mark every other point where the piece can be left: the bars, beats, grid points or custom cues that the transitions on offer wait for. A change of game input is heard at the next of them its transition uses. Where a transition can leave at any moment (or its points are too dense to draw), the stretch between the cues is shaded instead.
- **Where a change lands:** When you change a game input or pick a way on, a thin blue marker shows where the change was made (the playback position, when it applies at once) and a bright marker shows the point at which the music will move. A change or pick that is being held back shows a white marker where it will be heard. Pointing at an option in **Where next** shows an outlined marker where it would land, before you pick it.
- **Predicted next track banner:** Appears above the current entry whenever the next transition target is resolved. It follows your picks and input changes straight away, including while playback is paused or stopped and for changes that are still being held back.
- **Timestamped history:** Lists every input change you made (`0:02.1 You set · Combat Intensity Combat 1 → Combat 2`), every manual branch choice, every game-timer decision, and every scheduled transition with its sync point (`Next Bar at 0:05.2`, `Exit Marker`, etc.).

### Choose what happens next

Below each entry’s seek bar are the things the music does with the inputs as they are, and a button that opens every other way on:

- **Continue** (or **Continue · Part 2 of 3** when the music system would move on to another piece) lets the music go on with the current inputs.
- **Finish**, offered when the piece has an outro of a second or more past its exit cue; picking **Finish** plays the outro out to silence and stops. It is never preselected. Picking **Continue** afterwards resumes from the exit cue, and a game input change that moves the music takes the place of a **Finish** you picked.
- **Where next · N** opens a floating window listing all N places the music can go from that piece. Once you have picked one, the row shows it beside the button.

### The Where next window

The window lists every destination the decisions ahead allow. Each row names the music it leads to, the game inputs it would set, whether you have heard that music in this session, and when its transition is heard (`at once`, `at the next bar`, `at the exit cue`, and so on).

If a destination playlist makes a random choice on entry, each eligible audible opening segment has its own row. Picking a row sets the game inputs, including any sliders that drive its switches, and supplies the playlist draws for that segment. Picking another opening of the same playlist before the music has moved there plans the transition again with the new opening. The saved log records those draws and the session seed so replay and download rendering follow the same choices.

- **Up to date:** The list is ranked for the game inputs as they stand. Changing an input during a piece, or the game changing one, ranks the ways on again; the one you picked stays listed first.
- **Order:** Changes that stay inside the current game mode, star system and mission come first, ranked by listening history: unheard destinations, then playlists mixing heard and unheard music, with previously offered choices after fresh ones and distinct playlists before alternate configurations for the same playlist. Changes that leave the current mode, system or mission follow under **Elsewhere in the game**, ranked the same way. A matching music setup event can supply companion settings such as a mission beat; they are listed with the inputs the row sets.
- **Filter:** With many rows, type part of a piece name, an input or a status (`unheard`) to narrow the list.
- **Change:** Choose when a pick takes effect. **As soon as the music allows** makes the change now, and the music moves at the next decision point its transition waits for. **At the last decision point** lets the piece play on and makes the change just in time for its last decision point, so the piece is heard up to its exit cue (or its last bar or cue) before the music moves. A pick held back this way shows on its row and as a marker on the seek bar; seeking, picking something else or changing a game input cancels it.
- **Audition (▶ on each row):** Hear where a row leads before picking it. The audition plays from up to two seconds before the music would move, through the authored transition, to eight seconds into the first piece with audio that follows, then fades out. It honours the **Change** setting, so with **At the last decision point** you hear the end of the current piece running into the new one. The log is not touched: playback steps aside and afterwards goes on from where it stood, or stays paused. Click ■ to stop, or ▶ on another row to switch; anything else you do ends it first. A long silent rest on the way is skipped.
- **Keep open:** Tick it to keep the window open after a pick. It then follows playback and shows the new options as each piece arrives. The window can be dragged by its title bar and remembers its place and settings.
- **Pointing at a row** highlights the **Game Inputs** it would set, with their new values, and shows on the seek bar where the change would be heard.
- **Earlier pieces:** Opened from an earlier row, the window lists that piece's options; **Follow playback** returns it to the piece playing.

Click a row or press keys `1` through `9` for the first nine options, in the order listed (**Continue** and **Finish** first). Any option other than **Continue** and **Finish** is a plain game-input change, exactly as if you had set those values under **Game Inputs**. The music then moves the way the game's rules say, with the authored transition's sync point, fades, and transition segments (for example, switching **Combat Intensity** from `Combat 1` to `Combat 2` on TSG Solo schedules a `Next Bar` transition into **Combat 2/Combat 3**). You can pick again, or change any input, at any time, and the newest input wins. Picking **Continue** leaves the inputs as they are and cancels a **Finish** or a pick held back.

## Seek, replay, and branch

Music Logic keeps two synchronized seek bars:

- **Top transport seek bar:** Spans the entire recorded session (`#2 of 2`, total log duration).
- **Per-entry seek bar:** Spans a single entry in the log.

Seeking back into an earlier entry restarts playback from that timestamp and replays the recorded log: **Game Inputs** updates to show the recorded values at the playhead (even while paused), and your previously recorded choices and timed changes play back on schedule. Seeking forward plays whatever would be sounding at that moment, including a stinger or an overlapping outro part-way through. The same log always replays the same way: the music system's random draws (takes, playlist order, random cues) are fixed by the log.

To explore an alternate path from any earlier point:

- **Pick a different option** on an earlier entry, from its row or from **Where next** opened on that row: playback seeks to that entry's start and applies your pick there. Or **change a Game Input** while the playhead sits inside an earlier entry: it applies at the playhead. Either way the player removes the entries and recorded input changes that followed that point and continues live from your new decision.
- **Undo** (`Ctrl+Z`) takes back the last thing that changed the log's course: a pick, a game input change (a whole slider drag counts as one), a **Reset** or a loaded log. The log returns to how it stood and playback to the moment the change was made, still playing if it was. **Redo** (`Ctrl+Y` or `Ctrl+Shift+Z`) brings it back. A change still being held back is undone and redone the same way. The last hundred changes are kept until you start a new session.
- **Switch to Library mode** at any time to pause Music Logic while preserving its log, controller timers, and pending transitions. Return to **Music Logic** and press **Play** to resume.

## Save, load, and download logs

The transport actions at the top right manage the session log:

| Action | Behavior |
| --- | --- |
| **↶ Undo** / **↷ Redo** | Take back or bring back the last change to the log's course (see above). |
| **Reset** | Clears the log and returns to the initial **Game Inputs** setup. It can be undone. |
| **Save Log** | Writes the session to `Music Logic log.json`: its random seed, start event, starting game inputs, and every timed input change and pick. |
| **Load Log** | Opens a saved `.json` log against the matching catalog and pauses at the first entry. Seek to any entry before pressing **Play**. |
| **↓ Download** | Renders the entire log as a single 48 kHz stereo mix in the same formats as Library mode (WAV, MP3 128/192/320 kbps, Ogg Vorbis quality 4/7, or Ogg Opus 96/160 kbps). The mix follows the simulation, mid-piece input changes included. A session started from the Library begins at the chosen piece. |

The session is also kept automatically, per game version, in the app's local storage: the log and where playback was. Closing or reloading the app and returning to **Music Logic** restores it, paused where you left it. **Reset** clears what is kept. The undo history is not kept across a reload.

While a piece plays, the player pre-decodes the first segment of a pick held back and of the twelve best-ranked options, one recording at a time, so transitions start immediately when chosen. It retains up to 1.5 GB of decoded audio in memory for lookahead (or 0.5 GB when the environment reports less than 8 GB of device memory).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Begin, play, or pause Music Logic playback |
| `1`–`9` | Pick the corresponding option of the piece playing, in the order **Where next** lists them |
| `W` | Open or close **Where next** for the piece playing |
| `Ctrl+Z` | Undo the last change to the log's course |
| `Ctrl+Y`, `Ctrl+Shift+Z` | Redo it |

## Playback scope and limits

Music Logic follows the game's music switch containers, playlists, transition rules, entry/exit cues, in-music events, and silent controller timers. Keep these boundaries in mind:

- **Unplayed audio features:** Wwise seek actions, sound effects outside the music hierarchy, filters, pitch/speed changes, bus processing, and effects are omitted.
- **Switch tracks:** A switch track settles on its take from the game inputs about a second before its piece starts and keeps it until the piece ends.
- **Transition edge cases:** A jump to a playlist item absent from the catalog restarts that playlist from the top.
- **End of the music:** When the music system has nothing more to play and the game nothing more to do (for example, a playlist that has run out), playback stops and the log says so. An exhausted playlist is not restarted.
- **Older saved logs:** Logs are saved in version 2 of the format. Logs saved by earlier versions of the player cannot be opened; **Load Log** says so.
