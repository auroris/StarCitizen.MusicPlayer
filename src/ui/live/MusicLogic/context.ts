// What Music Logic's components share: the live store, the session's
// actions (setup.ts liveViewHandlers), what moves with the clock (read on
// each frame), and the removals of history lines.
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { LiveMoving } from "../../../../types/live.d.ts";
import type { createLive } from "../../../state/live.ts";
import type { liveViewHandlers } from "../setup.ts";
import type { Removals } from "../removal.ts";

export interface LiveUI {
  live: ReturnType<typeof createLive>;
  handlers: ReturnType<typeof liveViewHandlers>;
  /** Positions and levels now; the same object for every reader within one frame. */
  moving(): LiveMoving;
  removals: Removals;
}
export const LiveContext = createContext<LiveUI | null>(null);

export function useLive() {
  const ui = useContext(LiveContext);
  if (!ui) throw Error("Music Logic's components need a LiveContext");
  return ui;
}
