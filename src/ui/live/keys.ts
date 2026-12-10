// Music Logic's keys, given by the page's one listener (ui/shortcuts.ts)
// while it is shown: Space plays and pauses, 1–9 pick an option of the piece
// playing, W opens and closes "Where next", Ctrl+Z and Ctrl+Y undo and
// redo, and Escape gives up a removal waiting for its second click.
import type { KeyChecks } from "../shortcuts.ts";
import type { createLive } from "../../state/live.ts";
import type { liveViewHandlers } from "./setup.ts";
import type { Removals } from "./removal.ts";
import { liveKeyAction } from "./view-model.ts";

export function liveKeys({ live, handlers, removals }: {
  live: ReturnType<typeof createLive>; handlers: ReturnType<typeof liveViewHandlers>; removals: Removals;
}) {
  return (ev: KeyboardEvent, { dialogOpen }: KeyChecks) => {
    if (dialogOpen) return;
    if (removals.armed.peek() && ev.key === "Escape") {
      ev.preventDefault();
      return removals.disarm();
    }
    if ((ev.target as HTMLElement | null)?.closest?.("[aria-label='Pathbuilder'][role='region']")) return;
    const { open, pinned } = live.whereNext.ways.peek();
    if (open && ev.key === "Escape") {
      ev.preventDefault();
      return live.whereNext.hide();
    }
    const action = liveKeyAction(ev, live.structure.published.peek(), { open, pinned, when: live.whereNext.timing.peek() });
    if (!action) return;
    ev.preventDefault();
    if (action.type === "pathbuilder") { live.pathbuilder.open.value = !live.pathbuilder.open.peek(); return; }
    if (action.type === "history") return void handlers[action.handler]();
    if (action.type === "play") return void (action.handler && handlers[action.handler]());
    if (action.type === "ways") return action.show ? live.whereNext.show() : live.whereNext.hide();
    handlers.onChoose(action.index, action.id, action.when);
  };
}
