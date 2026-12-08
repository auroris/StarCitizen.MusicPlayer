# Music Logic mode

Music Logic emulates Star Citizen's Wwise interactive-music runtime and records each session as a seekable audio log. Configure a star system, mission, location, and combat state to hear switch resolution, gapless playlists, in-music events, silent logic timers, and authored transitions.

> Requires audio playback and game-state data: open `Data.p4k` in the desktop app or web player (`Audio`), or serve a catalog exported with the current extractor.

## Start a Music Logic session

- **Direct setup:** Switch to **Music Logic**, configure **Game Inputs**, and click **Begin**.
- **From Library mode:** Open an eligible cue in [Library mode](library.md), adjust **Game state** if needed, and click **Play in Music Logic**. The emulator loads the cue's switch path and state, simulates forward from the start event until the selected piece enters (including pre-entry), and begins playback there. If the piece is unreachable under those inputs, playback starts from the top and notes why. Takes are drawn by the music engine; Library take overrides are omitted.

Initial values are enforced across startup logic: when start-event actions or silent controllers overwrite one of your starting inputs (for example, resetting **Combat Intensity** to `Ambient`), the player immediately restores it and logs **Kept start setting**. If startup transitions away before that can apply, the startup sequence runs unheard, your inputs are restored, and playback starts where they first take effect. Startup lasts two seconds or so, and longer (up to 20 seconds) while a slider set for the start is still moving to its value or a silent controller has yet to answer it. After startup, game logic drives inputs normally.

### Example: TSG infiltration setup

In **Game Inputs**, set **Master** `PU`, **System Or Shared** `Star Systems`, **Star System** `Nyx System`, **Ingame Mission** `Mission Active`, **Nyx Missions** `TSG`, **Nyx TSG Progress** `TSG 5 Infiltrate`, **Nyx TSG Locations** `Internal`, **Combat Intensity** `Ambient`, and **Global State** `FPS`, then click **Begin**.

![Music Logic before Begin: Game Inputs set to PU, Star Systems, Nyx System, Cutscene Inactive, Mission Active, TSG, TSG 5 Infiltrate, Internal, Ambient, FPS and Global, with If I don't pick on Continue and the parameter sliders at their defaults](images/music-logic-setup.png)

### Game Inputs controls

- **Changes apply** (visible after playback starts) controls when input edits take effect:
  - **At once:** Applies immediately; the music transitions at the next allowed sync point.
  - **Next beat** / **Next bar:** Defers the edit so the resulting transition lands on the next beat or bar line, or on the first one it can still reach when the transition takes longer than that to be heard.
  - **Last decision point:** Defers the edit until the active piece's final decision point.

  Deferred edits display in amber with a dashed outline and a marker on the seek bar; additional edits while waiting batch together. Switching **Changes apply** while edits wait re-times them to the new setting (**At once** applies them immediately). Edits whose transition already waits at least that long apply immediately, as do edits made while the music is already on its way to another piece; mix-only edits apply on the target point, and seeking or picking an option clears pending edits.
- **Start event:** Shown when the catalog defines multiple global music start events.
- **Relevant vs. unused inputs:** Lists switches, states, and RTPC parameters referenced by the active branch and silent controllers. Click **Show unused (N)** to inspect or pre-set inactive inputs.
- **Silence indicator:** Reports in the **Game Inputs** header when current (or pending) values silence the piece (`The game silences this piece at these values.`) or specific layers (`2 of 5 layers silent at these values`).
- **Parameter sliders:** Adjust RTPC parameters (**FPS Intensity**, **Enemies In Combat**, **Gamemix Sidechain**, **UI Effect**, **Conversation Effect**, etc.) live; double-click to reset. Parameters drive both layer gain and silent logic timers, which advance stages and schedule state transitions such as **Combat Intensity** after their authored delays.

## Follow and steer the audio log

Played segments stack newest-first at the top of the log.

![A Music Logic session started with Play in Music Logic on TSG Solo · FPS/EVA · Ambient/Combat 1: raising Combat Intensity to Combat 2 at 0:05.0 led on the next bar into Combat 2/Combat 3, now entry 2 with Continue, Finish and Where next · 17 on its row and the predicted next track above it; entry 1 below is FADING OUT, both show 14/14 layers, their seek bars carry the decision points and exit cue, and entry 1 lists its timestamped history, from Your start setting kept to the Next Bar transition](images/music-logic-session.png)

### Reading a log entry

- **Header:** Entry index (`1`, `2`, …), track name, resolved switch path, and active layer count (`14/14 layers`).
- **Open in Library:** Opens the segment in [Library mode](library.md) with its state at that log point and pauses Music Logic (absent on silent rest segments).
- **Status tag:** `FADING OUT` marks a prior entry whose authored fade-out overlaps the incoming piece.
- **Seek bar and cues:** Scrubs within the segment. The blue marker is the **entry cue** (preceded by pre-entry lead-in); the yellow marker is the **exit cue** (followed by post-exit outro).
- **Decision points:** Small yellow ticks mark valid transition exits (bars, beats, grid lines, or custom cues). Immediate or overly dense exit windows render as a shaded band.
- **Change markers:** Thin blue marks where an input change or pick occurred; bright marks the scheduled transition point; white marks where a deferred change will be heard; an outlined marker previews a hovered **Where next** option.
- **Predicted next track:** Dashed banner above the log, on the same row as the filter, showing the resolved next destination, updated live even while paused or with deferred changes pending.
- **History:** Timestamped lines of what happened while the entry played, rebuilt from the log whenever it is replayed (seeking, undo, **Load Log**, a removal), so the same log always shows the same lines:
  - **Yours** (blue): your edits (`You set · Combat Intensity Ambient → Combat 2`), your picks (`Chosen: …`, including `Chosen: Continue` and `Chosen: Finish`), and an edit still held back by **Changes apply**, as an amber `Waiting · Combat Intensity → Combat 2` line where it will be heard.
  - **Game state**: what the game's logic or an in-music event set, named after it (`Game · …`, `<event> · …`), and `Kept start setting · …`. A parameter that moves over time says so (`… 0 → 100 over 2 s`).
  - **Music system** (yellow, a little smaller and dimmer): transitions with their sync point (`Transition to … · Next Bar at 0:05.2`), noting `(bridge segment missing)`, `(jump target missing, from the top)` or `(entered at its entry cue)` where the engine could not do what the rule asks; bridge segments (`Bridge · …`); in-music events (`Music event · …`, unless what the event set is already a Game line naming it); stingers (`Stinger · … at 0:12.0`, where it sounds); switch-track swaps (`Layer swap · L2 → Combat 2 at …`, where it lands, marked `(cancelled)` when taken back first); fade-outs and stops.
  - **Logic timers** (green, smaller and dimmer): pieces and timers on the game's silent logic lanes (`Logic timer · …`, `Logic event · …`; a loop is counted on its first line, `×3`) and `No music for this situation`.

  Pointing at a line (or focusing it with `Tab`) shows a dashed ghost playhead where it happened, with its time, on the entry's seek bar and on the top transport seek bar; a transition line also outlines where it lands. Click a line or press `Enter` on it to seek there; like any seek, this keeps the rest of the log. Your own edits and picks carry a **×** that removes them from the log (see [Seek, replay, and branch](#seek-replay-and-branch)); the **×** on a `Waiting` line cancels that edit.
- **Filter:** The options at the right above the log (**Yours**, **Game state**, **Music system**, **Logic timers**) show or hide those families of lines; **Logic timers** starts hidden. The choice is remembered and changes only what is shown.

### Choose what happens next

Each entry row lists the immediate actions below its seek bar:

- **Continue** (or **Continue · Part 2 of 3**): Proceeds under current inputs and clears any **Finish** or deferred pick.
- **Finish:** Shown when a segment has ≥ 1 s of outro past its exit cue. Plays the outro to silence and stops. Never preselected; superseded by **Continue** or a transitioning input change.
- **Where next · N:** Opens the floating window listing all N reachable destinations; a chosen destination displays beside the button.

### The Where next window

Lists every destination reachable from the segment's remaining decision points, showing target music, inputs set, heard status, and transition timing (`at once`, `at the next bar`, `at the exit cue`, etc.). For random-entry playlists, each eligible audible opening segment appears as its own row; picking one applies its inputs (including switch-driving sliders) and locks its playlist draw in the log for deterministic replay and rendering. Re-picking a different opening before the transition fires re-plans the transition.

- **Ranking:** Re-ranks dynamically as inputs change while pinning an active pick at the top. Destinations within the current mode, star system, and mission come first — prioritizing unheard targets, partially unheard playlists, fresh options, and distinct playlists — followed by **Elsewhere in the game** under the same ranking. Matching setup events contribute companion settings (such as mission beats) shown alongside the row's inputs.
- **Filter:** Filters rows by piece name, input name/value, or status (`unheard`).
- **Change timing:** **As soon as the music allows** applies immediately at the next valid sync point; **At the last decision point** holds the pick until the piece's final exit opportunity (shown on the row and seek bar; cancelled by seeking, re-picking, or editing inputs).
- **Audition (`▶`):** Previews a row from up to 2 s before the transition through 8 s into the first audible target segment, then fades out. Honours **Change**, skips long silent rests, and leaves the log untouched (`■` stops, another `▶` switches, any other action exits audition).
- **Keep open / earlier rows:** Pin the window across transitions (position and settings persist). Opening **Where next** from an earlier log entry inspects that entry's options; **Follow playback** snaps back to the active piece.
- **Hover preview and shortcuts:** Hovering highlights the target **Game Inputs** and previews the landing marker on the seek bar. Click a row or press `1`–`9` (ordered with **Continue** and **Finish** first). Every destination pick is a standard game-input change and follows authored transition rules; the newest edit always wins.

## Seek, replay, and branch

The top transport seek bar spans the full session (`#2 of 2`, total duration); each entry seek bar spans that segment.

Seeking into an earlier entry replays the recorded timeline deterministically — updating **Game Inputs** at the playhead (even while paused), firing logged edits on schedule, and preserving all random draws (takes, playlist order, random cues). Seeking forward reconstructs mid-overlap state, including active stingers and overlapping outros.

- **Branching:** Picking an option on an earlier entry seeks to that entry's start and applies the pick; editing a **Game Input** while positioned inside an earlier entry applies at the playhead. Both truncate downstream log entries and continue live from the new state.
- **Removing an edit or a pick:** The **×** on one of your history lines (or `Delete` on the focused line) takes that edit or pick out of the log and moves the playhead to where it was; playing, the music plays on from there. An edit goes from every command behind it (a whole slider drag) and only for that input: other inputs changed with it stay. Removing **Finish** lets the music go on past the exit cue. Removing the **Continue** that gave up a **Finish** brings that **Finish** back: the log ends at the piece's exit cue, and whatever was logged after it goes. (The **Continue** logged when an edit takes the place of a **Finish** belongs to that edit: it has no line of its own and goes with the edit. An edit held back by **Changes apply** logs it when the edit is made; until then the piece shows **Continue**, and cancelling the edit leaves the **Finish** standing. A **Continue** you pick yourself keeps its own line, even at the same moment as an edit.) Everything else in the log keeps its recorded time. A later pick whose entry is no longer the same piece, or no longer offers that destination, cuts the log there: it and everything logged after it go. The **×** is amber from the start on an edit or pick the music probably depends on: one whose move is still planned, one a piece the music entered was chosen by (also through the game's logic, such as a logic timer your edit started that then set a state the music follows), a **Finish** that stands, and the **Continue** that gave one up; an edit or pick whose planned move you replaced or took back before it was made is no longer marked. That is a quick hint, worked out as the log is written; pointing at the **×** checks exactly, and its answer then decides. Pointing at the **×** first replays the log without the event; when that changes the music (other pieces, the same pieces at other times, a different next track where the log ends, or a later pick that no longer fits; a change to the mix alone does not count) the **×** turns amber, and a click only arms it: the line says what would change (`The music stays on … instead of moving to … at 0:05.2`, `The music goes on to … instead of ending with …`, and how many later picks no longer apply), and a second click removes. `Escape`, moving away, or a few seconds without a click give it up.
- **Undo / Redo:** `Ctrl+Z` undoes the last log mutation (pick, input change with slider drags coalesced, deferred edit or its cancellation, a removed edit or pick, **Reset**, or **Load Log**) and restores playhead and transport state, and the inputs an undone edit set (what **Reset** returns to); `Ctrl+Y` / `Ctrl+Shift+Z` redoes (a **Reset** redone returns to setup with the inputs set there). A step whose log no longer replays stays where it is in the history. Keeps up to 100 entries per session.
- **Switching to Library:** Pauses Music Logic while preserving the log, timer states, and pending transitions until you return and press **Play**.

## Save, load, and download logs

| Action | Behavior |
| --- | --- |
| **↶ Undo** / **↷ Redo** | Steps backward or forward through up to 100 log mutations. |
| **Reset** | Clears the log and returns to **Game Inputs** setup (undoable). |
| **Save Log** | Exports `Music Logic log.json` (game version, engine timing-rules revision, seed, start event, initial inputs, timed edits, and picks), with a list (`required`) of the edits and picks the music probably depends on, for whoever reads the file. **Load Log** works them out again and ignores that list; a log without it loads as before. A **Continue** an edit logged in place of a **Finish** is marked `carried` (the log says it marks them with `carries`) and names that edit by its place in the log's commands (`command`), so removing another edit made at the same moment leaves it; in an older log without `carries`, one at the same moment as an edit is taken as the edit's, and without `command` it goes with any edit of that moment that is removed, as before. Players that predate `command` load such logs all the same. |
| **Load Log** | Imports a `.json` log, paused at entry 1. A log is replayed with the music of the game version that is open; one recorded with another version, or by other engine timing rules (an earlier or later player whose emulation timed music differently, or a log saved before the rules were recorded), still loads and may play differently; the status line then reads `Loaded <file>; for other game version <version>`, `…; for other engine rules`, or `…; for other game version <version> and engine rules`. Edits and picks keep their recorded times; a piece handed over from Library is found again where it now comes up, and a log ending in **Finish** ends at that piece's exit cue as it falls now. A long log loads however long its replay takes; a log that fails to load leaves the session, undo and redo as they were. |
| **↓ Export mix** | Renders the full log (starting from the chosen piece if launched from Library) as a 48 kHz stereo mix in WAV, MP3 (128/192/320 kbps), Ogg Vorbis (q4/q7), or Ogg Opus (96/160 kbps). |

Sessions autosave per game version in local storage (log, playhead, and the changes held back: a pick held for the last decision point, edits waiting on **Changes apply**) and restore paused on reload, however long the log; one stopped because nothing more played restores at the point **Play** starts it from, one a **Finish** stopped restores finished. **Reset** clears the saved session; so does a saved session this player can no longer load, while one that fails to load for another reason is kept and tried again on the next reload. Undo history does not persist across reloads.

Audio decodes in five-second pieces, in the order it is needed: the next twenty seconds of what is playing, then the opening ten seconds of any option whose **▶** you point at in **Where next** and of the track the music system will move to next, then the remainder of the current piece. A slow disk or connection that only just keeps up with playback therefore still has the next track's opening ready. A change of plan drops the previous prediction's audio; closing **Where next**, or a new set of options, drops what was decoded for the options pointed at.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Begin, play, or pause |
| `1`–`9` | Pick the corresponding option on the active piece (in **Where next** order) |
| `W` | Toggle **Where next** for the active piece |
| `Enter` | On a focused history line: seek there |
| `Delete` | On a focused history line of yours: remove that edit or pick (a second press confirms one that changes the music) |
| `Ctrl+Z` | Undo last log mutation |
| `Ctrl+Y`, `Ctrl+Shift+Z` | Redo |

## Playback scope and limits

Music Logic emulates Wwise switch containers, playlists, transition rules, entry/exit cues, in-music events, and silent logic controllers with these boundaries:

- **Filters:** Tracks play through the low-pass and high-pass filters set on them and on the objects above them, including game-parameter curves, state offsets, and clip LPF automation. Filter values (0–100) map to cutoff frequencies by Wwise's published curve; the filters themselves are Web Audio's, so their slope can differ slightly from the game's.
- **Randomizers:** Where a track or an object above it has a random range on its volume, low-pass or high-pass filter, each piece that plays draws an offset in that range (evenly spread; one draw per object for the piece's whole life) and adds it to the value the game sets, states, and parameters give. The draws come from the log's seed and the piece's place in it, so the same piece sounds the same live, after a seek or undo, from a reloaded log, and in a download.
- **Insert effects:** Tracks play through the effects set on them or inherited from the objects above them (an object that overrides its parent's effects uses its own list, even an empty one), as the game hears them in Library, Music Logic, and downloads. Parametric EQ, Gain, and Flanger are played; a slot the game bypasses, an effect rendered into the recording when the bank was built, and other plug-ins are not. EQ bands follow their game-parameter curves, such as the weapons meter on Stanton · Scripted ASD Delve, and the Flanger's wet/dry mix follows `propagation_pressurePhysicalAudible`; which plug-in parameter a curve moves is inferred from the game's data. The EQ's filters are Web Audio's (its shelves have a fixed slope). The Flanger is an approximation built from plain delays: its feedback is unrolled into a few delayed copies, its LFO is a sine with one phase for both channels, and the exact delay sweep and wet/dry law are assumed. An index saved before effects were read (index layout 8) plays without them.
- **Omitted audio features:** Wwise seek actions, non-music SFX, pitch/speed modulation, and bus processing.
- **Switch tracks:** Follow the game inputs until their segment is committed, shortly before it starts (the tracks' authored look-ahead time, 100 or 400 ms in the game's data). After that, a change swaps the sub-track at the first sync point the track's own rule allows, with that rule's fades, while the rest of the segment plays on.
- **Playlists:** A playlist left and entered again continues where it was: Step groups play their next item, and avoid-repeat history and shuffle rounds carry over.
- **Transition lead time:** A transition waits for the first sync point that leaves time for what it plays beforehand (the outgoing fade-out, the incoming pre-entry and fade-in), so an "immediate" change can land a little later than the input that caused it.
- **Missing playlist targets:** Jumping to a playlist item absent from the catalog restarts that playlist from the top.
- **Exhausted playlists:** When the engine has no remaining audio or scheduled events, playback stops and logs the end instead of looping an exhausted playlist.
- **Log format version:** **Load Log** requires format v2 logs and rejects logs from older versions.
