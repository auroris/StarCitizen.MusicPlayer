import type { LiveLine, LiveSnapshot, RemovalTrial } from "../types/live.d.ts";
import type { ghostMarks } from "./live-dom.ts";
import type { liveViewHandlers } from "./live-setup.ts";

type Handler = Pick<ReturnType<typeof liveViewHandlers>, "onSeek" | "onTrial" | "onRemove" | "onCancelHeld">;
type Ghost = ReturnType<typeof ghostMarks>;
interface EntryRow { node: HTMLElement; index: number; ghost: Ghost }
export interface HistoryRow extends HTMLLIElement {
  line: LiveLine; x: HTMLButtonElement; note: HTMLSpanElement; key?: string; spot?: string;
  trial?: { key?: string; log?: string; required?: LiveLine["required"]; result: RemovalTrial | null } | null;
}

// The history lines under each Music Logic entry: pointing at one shows when
// it happened on its entry's bar and on the whole log's; clicking it (or
// Enter) seeks there. Seeking never shortens the log. The leading slot holds
// a dot, or on the listener's own lines a × that takes the event out of the
// log (Delete on the line does the same). Pointing at the ×, or focusing it,
// tries the removal first: one that changes the music shows a warning, and
// takes a second click, with what changes said under the line. Before that,
// the × of a line the music probably depends on (`required`) warns already;
// once tried, the trial alone decides. A change still held back is cancelled
// at once.
import { el, setText, toggle } from "./ui.ts";
import { DEPENDS, droppedNote, historyTime, lineKey, lineSpot, lineText, removeLabel } from "./live-view-model.ts";
import { placeGhost, setAttr } from "./live-dom.ts";

export const ARM_DELAY = 150, // pointing at a × this long tries its removal
  ARMED = 4000; // a removal waiting for its second click goes after this long

// `getSnap`: the snapshot shown; `topGhost`: the whole log's ghost marks;
// `later`/`cancel`: setTimeout and clearTimeout. Each entry row `r` given to
// historyRow has { node, index, ghost }.
export function createHistoryLines({ handlers, getSnap, topGhost, later, cancel }: {
  handlers: Handler; getSnap(): LiveSnapshot | null; topGhost: Ghost;
  later: typeof globalThis.setTimeout; cancel: typeof globalThis.clearTimeout;
}) {
  let hover: { r: EntryRow; row: HistoryRow } | null = null; // { r, row }: the line pointed at or focused
  let armed: { row: HistoryRow; timer: ReturnType<typeof setTimeout> } | null = null; // { row, timer }: the line whose removal waits for a second click
  const pointing = new Map<HistoryRow, ReturnType<typeof setTimeout>>(); // row → the timer that tries its removal

  function stopPointing(row: HistoryRow) {
    if (!pointing.has(row)) return;
    cancel(pointing.get(row));
    pointing.delete(row);
  }

  function historyRow(r: EntryRow) {
    const row = el("li", "", "live-line") as HistoryRow;
    const mark = el("span", "", "live-line-mark");
    mark.setAttribute("aria-hidden", "true");
    row.append(mark, el("span", "", "live-line-time"), el("span", "", "live-line-text"));
    row.setAttribute("tabindex", "0");
    row.x = el("button", "×", "live-line-x");
    row.x.type = "button";
    row.note = el("span", "", "live-line-note");
    row.note.setAttribute("role", "status");
    const seek = () => row.line.kind !== "waiting" && handlers.onSeek(r.index, row.line.at);
    // A click on the × is the ×'s alone.
    row.onclick = (ev) => (ev?.target as Element | null)?.closest?.(".live-line-x") || seek();
    row.x.onclick = (ev) => {
      ev?.stopPropagation?.();
      press(row);
    };
    row.x.addEventListener("mouseenter", () => {
      stopPointing(row);
      pointing.set(row, later(() => {
        pointing.delete(row);
        trialOf(row);
      }, ARM_DELAY));
    });
    row.x.addEventListener("mouseleave", () => stopPointing(row));
    row.x.addEventListener("focus", () => trialOf(row));
    row.addEventListener("keydown", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
      if (ev.key === "Escape" && armed?.row === row) {
        ev.preventDefault();
        ev.stopPropagation();
        return disarm();
      }
      if (ev.key === "Delete" && removeLabel(row.line)) {
        ev.preventDefault();
        return press(row);
      }
      // Enter on the × is a click on it.
      if (ev.key !== "Enter" || ev.target !== row) return;
      ev.preventDefault();
      seek();
    });
    for (const type of ["mouseenter", "focus"]) row.addEventListener(type, () => point(r, row));
    for (const type of ["mouseleave", "blur"]) row.addEventListener(type, () => unpoint(row));
    row.addEventListener("mouseleave", () => armed?.row === row && disarm());
    // Focus moving between the line and its × keeps a removal waiting.
    const away = (ev: FocusEvent) => armed?.row === row && !row.contains(ev?.relatedTarget as Node | null) && disarm();
    row.addEventListener("blur", away);
    row.x.addEventListener("blur", away);
    return row;
  }

  function patchLine(row: HistoryRow, line: LiveLine) {
    row.line = line;
    const cls = "live-line kind-" + (line.kind ?? "game");
    if (row.className !== cls) row.className = cls;
    const [mark, time, text] = row.children,
      said = lineText(line);
    setText(time, historyTime(line.at));
    setText(text, said);
    const waiting = line.kind === "waiting";
    setAttr(row, "aria-label", (waiting ? "Waiting to be heard at " : "Seek to ") + historyTime(line.at) + ": " + said);
    row.title = waiting ? "Held back until then" : "Seek here";
    // A row reused for another line, or a log that changed, starts afresh;
    // pointed at, its ghost goes with the line it showed.
    const key = lineKey(line);
    if (row.key !== key || (row.trial && row.trial.log !== getSnap()?.logKey)) {
      if (armed?.row === row) disarm();
      // The × was pointed at for the line the row showed before.
      if (row.key !== key) stopPointing(row);
      row.key = key;
      row.trial = null;
    }
    // Music playing on can make the line required after it was tried (a
    // piece entered since read what it set): the newer hint then stands.
    if (row.trial && row.trial.required !== line.required && armed?.row !== row) row.trial = null;
    const spot = lineSpot(line);
    if (row.spot !== spot && hover?.row === row) unpoint(row);
    row.spot = spot;
    const removable = !!removeLabel(line);
    if (removable !== (row.x.parentNode === mark)) {
      if (removable) {
        mark.append(row.x);
        mark.removeAttribute("aria-hidden");
      } else {
        row.x.remove();
        mark.setAttribute("aria-hidden", "true");
      }
      toggle(mark, "has-x", removable);
    }
    if (removable) paintX(row);
  }

  // A row taken out of its entry's list: its × can no longer be pointed at.
  function release(row: HistoryRow) {
    stopPointing(row);
  }

  function paintX(row: HistoryRow) {
    const x = row.x,
      label = removeLabel(row.line),
      t = row.trial?.result,
      on = armed?.row === row;
    // Until it is tried, a line the music probably depends on warns too.
    const hint = !t && !!row.line.required;
    setText(x, on ? "Remove?" : "×");
    toggle(x, "warn", t ? !!t.substantial : hint);
    toggle(x, "armed", on);
    setAttr(x, "aria-label", on ? "Confirm: " + label : label);
    const said = t?.substantial ? ". " + t.note : hint ? ". " + DEPENDS : row.line.kind === "waiting" ? "" : " from the log";
    const title = label + said + (on ? " Click again to remove." : "");
    if (x.title !== title) x.title = title;
  }
  // The trial of removing a row's line, asked of the session each time the ×
  // is pointed at or pressed: the session keeps its answer while the log
  // stands, but music playing on at the end of the log makes it longer, and
  // what was no change a minute ago can be one now. Null for a line that
  // names nothing to remove.
  function trialOf(row: HistoryRow) {
    const line = row.line;
    if (!line || line.kind === "waiting" || !removeLabel(line)) return null;
    row.trial = { key: row.key, log: getSnap()?.logKey, required: line.required, result: handlers.onTrial?.(line) ?? null };
    paintX(row);
    return row.trial.result;
  }
  function press(row: HistoryRow) {
    const line = row.line;
    if (line.kind === "waiting") return void (line.input != null && handlers.onCancelHeld?.(line.input));
    if (armed?.row === row) {
      disarm();
      return void handlers.onRemove?.(line);
    }
    const t = trialOf(row);
    if (!t) return;
    if (!t.substantial) return void handlers.onRemove?.(line);
    disarm();
    armed = { row, timer: later(disarm, ARMED) };
    setText(row.note, t.note + (t.dropped ? " " + droppedNote(t.dropped) + "." : ""));
    row.append(row.note);
    paintX(row);
  }
  function disarm() {
    if (!armed) return;
    const { row, timer } = armed;
    armed = null;
    cancel(timer);
    row.note.remove();
    if (removeLabel(row.line)) paintX(row);
  }
  function point(r: EntryRow, row: HistoryRow) {
    if (hover && hover.row !== row) placeGhost(hover.r.ghost, null);
    hover = { r, row };
    paintGhost();
  }
  function unpoint(row: HistoryRow) {
    if (hover?.row !== row) return;
    placeGhost(hover.r.ghost, null);
    hover = null;
    paintGhost();
  }
  // The entry's bar has the line at its own time; the whole log's bar at
  // the entry's offset plus that.
  function paintGhost() {
    const snap = getSnap();
    const e = hover?.row.parentNode && hover.r.node.parentNode ? snap?.entries[hover.r.index] : null,
      line = e ? hover?.row.line : null,
      offset = e?.offset ?? 0;
    if (hover) placeGhost(hover.r.ghost, line?.at ?? null, line?.when, e?.duration);
    placeGhost(topGhost, line ? offset + line.at : null, line?.when == null ? null : offset + line.when, snap?.timeline?.duration);
  }

  return {
    historyRow,
    patchLine,
    release,
    paintGhost,
    disarm,
    // The row whose removal waits for a second click, if any.
    get armedRow() {
      return armed?.row ?? null;
    },
    // No timer of these lines fires after this.
    dispose() {
      for (const row of [...pointing.keys()]) stopPointing(row);
      disarm();
    },
  };
}
