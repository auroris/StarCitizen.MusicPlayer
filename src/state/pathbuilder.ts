import { batch, signal } from "@preact/signals-core";
import type { MusicSession } from "../music-logic/session/session.ts";
import type { Route } from "../music-logic/session/route.ts";
import type { prefs } from "./prefs.ts";

export function pathbuilder(session: () => MusicSession | undefined, store: ReturnType<typeof prefs>) {
  const key = "sc-music.pathbuilder",
    open = signal(false),
    route = signal<Route | null>(null),
    routeStatus = signal("");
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
  let routeKey = "";
  function sync() {
    const s = session();
    const nextRoute = s?.route ?? null;
    const nextStatus = s?.routeStatus ?? "";
    const sig = nextRoute ? JSON.stringify(nextRoute) : "";
    if (sig === routeKey && nextStatus === routeStatus.peek()) return;
    routeKey = sig;
    batch(() => {
      route.value = nextRoute ? { ...nextRoute, hops: nextRoute.hops.slice() } : null;
      routeStatus.value = nextStatus;
    });
  }
  return {
    open,
    route,
    routeStatus,
    sync,
    session,
    saved,
    remember(change: Settings) {
      Object.assign(saved, change);
      store.setJSON(key, saved);
    },
  };
}
