import { signal } from "@preact/signals-core";
import type { MusicSession } from "../music-logic/session/session.ts";
import type { prefs } from "./prefs.ts";
export function pathbuilder(session: () => MusicSession | undefined, store: ReturnType<typeof prefs>) {
  const key = "sc-music.pathbuilder",
    open = signal(false);
  type Settings = {
    depth?: number;
    every?: boolean;
    zoom?: number;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  };
  const saved = (store.getJSON(key, {}) ?? {}) as Settings;
  return {
    open,
    session,
    saved,
    remember(change: Settings) {
      Object.assign(saved, change);
      store.setJSON(key, saved);
    },
  };
}
