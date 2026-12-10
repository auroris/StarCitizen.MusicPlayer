// Music Logic's top panel, in the Library transport's look: the piece
// playing, the log's actions, Play/Pause and Stop, and a seek bar over the
// whole log with the ghost of the history line pointed at.
import { useRef } from "preact/hooks";
import { useLive } from "../context.ts";
import { liveTransportModel, playAction } from "../../view-model.ts";
import { Kicker } from "../../../primitives/Kicker/Kicker.tsx";
import { PlayButton } from "../../../primitives/PlayButton/PlayButton.tsx";
import { SeekBar } from "../../../primitives/SeekBar/SeekBar.tsx";
import { TopGhost } from "./TopGhost.tsx";

export function TopBar() {
  const { live, handlers, moving } = useLive();
  const f = live.structure.field;
  const phase = f("phase").value ?? "setup",
    current = f("current").value ?? null,
    timeline = f("timeline").value;
  const m = liveTransportModel({
    phase, starting: !!f("starting").value, canUndo: !!f("canUndo").value, canRedo: !!f("canRedo").value,
    canDownload: !!f("canDownload").value, busy: f("busy").value ?? null, current, entries: live.structure.entryIds.value,
  });
  const file = useRef<HTMLInputElement | null>(null);
  return (
    <div role="group" aria-label="Session transport" class="transport live-top">
      <div class="transport-head">
        <div class="track-title">
          <h2 title={m.titleTip}>{m.title}</h2>
          <Kicker text={m.kicker} />
        </div>
        <div class="transport-actions">
          <button type="button" class="ghost-btn" disabled={m.undoDisabled} title="Take back the last pick, input change, reset or loaded log (Ctrl+Z)" onClick={handlers.onUndo}>↶ Undo</button>
          <button type="button" class="ghost-btn" disabled={m.redoDisabled} title="Bring back what was undone (Ctrl+Y)" onClick={handlers.onRedo}>↷ Redo</button>
          <button type="button" class="ghost-btn" disabled={m.resetDisabled} title="Clear the log back to the initial conditions" onClick={handlers.onReset}>Reset</button>
          <button type="button" class="ghost-btn" disabled={m.saveDisabled} onClick={handlers.onSaveLog}>Save Log</button>
          <button type="button" class="ghost-btn" disabled={m.loadDisabled} onClick={() => file.current?.click()}>Load Log</button>
          <button type="button" class="ghost-btn" disabled={m.downloadDisabled} title="Export the whole log as one audio file" onClick={handlers.onDownload}>{m.downloadText}</button>
          <input ref={file} type="file" accept=".json,application/json" hidden
            onChange={(event) => {
              const input = event.currentTarget, selected = input.files?.[0];
              input.value = "";
              if (selected) handlers.onLoadLog(selected);
            }} />
        </div>
      </div>
      <div class="transport-deck">
        <PlayButton text={m.playText} title={m.playTitle} loading={m.playLoading} disabled={m.playDisabled}
          onPress={() => handlers[playAction(phase).handler]()} />
        <button type="button" class="icon-btn" title="Stop" aria-label="Stop" disabled={m.stopDisabled} onClick={handlers.onStop}>■</button>
        {/* The top bar spans the whole log; each entry has its own bar below. */}
        <SeekBar label="Seek" wrap="live-seek-wrap" disabled={m.seekDisabled}
          read={() => ({ position: current ? moving().timeline : 0, duration: timeline?.duration ?? 0 })}
          onSeek={(seconds) => current && handlers.onSeekLog(seconds)}>
          <div class="live-ticks">
            <TopGhost />
          </div>
        </SeekBar>
      </div>
    </div>
  );
}
