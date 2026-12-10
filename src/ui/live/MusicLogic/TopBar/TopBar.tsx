// Music Logic's top panel, in the Library transport's look: the piece
// playing, the log's actions, Play/Pause and Stop, and a seek bar over the
// whole log with the ghost of the history line pointed at.
import { useRef } from "preact/hooks";
import { useLive } from "../context.ts";
import { liveTransportModel, playAction } from "../../view-model.ts";
import { PlayButton } from "../../../primitives/PlayButton/PlayButton.tsx";
import { SeekBar } from "../../../primitives/SeekBar/SeekBar.tsx";
import { TopGhost } from "./TopGhost.tsx";
import { Button } from "../../../primitives/Button/Button.tsx";
import { TrackTitle } from "../../../library/LibraryDetail/Transport/TrackTitle/TrackTitle.tsx";
import { TransportPanel } from "../../../primitives/TransportPanel/TransportPanel.tsx";
import { SeekMarkers } from "../SeekMarkers/SeekMarkers.tsx";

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
    <TransportPanel sticky label="Session transport"
      title={<TrackTitle name={m.title} title={m.titleTip} context={m.kicker} />}
      actions={<>
        <Button variant="ghost" aria-expanded={live.pathbuilder.open.value} title="Plan a route through the music (P)"
          onClick={() => { live.pathbuilder.open.value = !live.pathbuilder.open.peek(); }}>
          <span aria-hidden="true">⑂</span> Pathbuilder
        </Button>
        <Button variant="ghost" disabled={m.undoDisabled} title="Take back the last pick, input change, reset or loaded log (Ctrl+Z)" onClick={handlers.onUndo}>↶ Undo</Button>
        <Button variant="ghost" disabled={m.redoDisabled} title="Bring back what was undone (Ctrl+Y)" onClick={handlers.onRedo}>↷ Redo</Button>
        <Button variant="ghost" disabled={m.resetDisabled} title="Clear the log back to the initial conditions" onClick={handlers.onReset}><span aria-hidden="true">↺</span> Reset</Button>
        <Button variant="ghost" disabled={m.saveDisabled} onClick={handlers.onSaveLog}><span aria-hidden="true">⇩</span> Save Log</Button>
        <Button variant="ghost" disabled={m.loadDisabled} onClick={() => file.current?.click()}><span aria-hidden="true">⇧</span> Load Log</Button>
        <Button variant="ghost" disabled={m.downloadDisabled} title="Export the whole log as one audio file" onClick={handlers.onDownload}>{m.downloadText}</Button>
        <input ref={file} type="file" accept=".json,application/json" hidden
          onChange={(event) => {
            const input = event.currentTarget, selected = input.files?.[0];
            input.value = "";
            if (selected) handlers.onLoadLog(selected);
          }} />
      </>}>
      <PlayButton text={m.playText} title={m.playTitle} loading={m.playLoading} disabled={m.playDisabled}
        onPress={() => handlers[playAction(phase).handler]()} />
      <Button size="icon" title="Stop" aria-label="Stop" disabled={m.stopDisabled} onClick={handlers.onStop}>■</Button>
      {/* The top bar spans the whole log; each entry has its own bar below. */}
      <SeekBar label="Seek" wrap disabled={m.seekDisabled}
        read={() => ({ position: current ? moving().timeline : 0, duration: timeline?.duration ?? 0 })}
        onSeek={(seconds) => current && handlers.onSeekLog(seconds)}>
        <SeekMarkers>
          <TopGhost />
        </SeekMarkers>
      </SeekBar>
    </TransportPanel>
  );
}
