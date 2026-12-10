import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useLive } from "../context.ts";
import { FloatingWindow } from "../../../primitives/FloatingWindow/FloatingWindow.tsx";
import { Builder, type Graph } from "../../../../music-logic/pathbuilder/expand.ts";
import { Toolbar } from "./Toolbar/Toolbar.tsx";
import { ChainList } from "./ChainList/ChainList.tsx";
import { describeFamily, families } from "../../../../music-logic/pathbuilder/families.ts";
import { startingPoints, type Entry } from "../../../../music-logic/pathbuilder/entries.ts";
import { ancestors } from "../../../../audio/wwise.ts";
import { findPath } from "../../../../music-logic/pathbuilder/path.ts";
import { setRoute, type Hop } from "../../../../music-logic/session/route.ts";
import type { Piece } from "../../../../music-logic/pathbuilder/links.ts";
import type { MusicSession } from "../../../../music-logic/session/session.ts";
import { EntryList } from "./EntryList/EntryList.tsx";
import { Links } from "./Graph/Links/Links.tsx";
import { layout } from "./model.ts";
import { Boxes } from "./Graph/Boxes/Boxes.tsx";
import { groupName, valueName } from "../../../../music-logic/advisor.ts";
import * as styles from "./Pathbuilder.module.css";

const empty: Graph = { boxes: new Map(), edges: [] };
const indices = new WeakMap<MusicSession, Map<number, Entry[]>>();
const clampZoom = (n: number) => Math.max(0.25, Math.min(2, n));
export function Pathbuilder() {
  const { live, removals } = useLive(),
    state = live.pathbuilder,
    s = state.session();
  const snapshot = live.structure.published.value;
  const activeRoute = state.route.value,
    routeStatus = state.routeStatus.value;
  const e = s?.entries?.[snapshot?.current?.index ?? -1];
  const [pinned, pin] = useState<Piece | null>(null),
    [follow, setFollow] = useState(true);
  const [mode, show] = useState<"graph" | "entries" | "chains" | number>("graph"),
    [query, search] = useState("");
  const [depth, setDepth] = useState(state.saved.depth ?? 4),
    [every, all] = useState(!!state.saved.every);
  const [zoom, scale] = useState(state.saved.zoom ?? 1),
    [graph, publish] = useState<Graph>(empty);
  const [entries, list] = useState<Entry[] | null>(null);
  const [point, hover] = useState<number | null>(null),
    [status, say] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const builder = useMemo(() => (s?.catalog ? new Builder(s) : null), [s]);
  const startEvent = snapshot?.startEvent ?? s?.startEvent;
  const index = useMemo(
    () => (s?.catalog ? families(s) : new Map<number, ReturnType<typeof describeFamily>>()),
    [s, startEvent],
  );
  const current = e && e.target != null ? { segment: e.segmentId, target: e.target, sync: s!.sync } : null;
  const root = follow && current ? current : (pinned ?? current);
  const page = typeof mode === "number" ? "chains" : mode === "graph" && !root ? "entries" : mode;
  const route = activeRoute?.hops ?? [];
  const shownRoute = root?.segment === current?.segment ? route : [];
  const source = current?.segment ?? root?.segment;
  const familyIds = root && s ? ancestors(root.segment, s.nodes).filter((i) => index.has(i)) : [];
  const [heights, setHeights] = useState(new Map<number, number>());
  useLayoutEffect(() => {
    const next = new Map<number, number>();
    for (const box of viewport.current?.querySelectorAll<HTMLElement>("[data-song]") ?? [])
      next.set(Number(box.dataset.song), box.offsetHeight);
    if (next.size !== heights.size || [...next].some(([id, h]) => heights.get(id) !== h)) setHeights(next);
  }, [graph, page]);
  const geometry = useMemo(
    () => layout(graph, new Set(s?.entries?.map((e) => e.segmentId)), heights),
    [graph, heights, e?.id],
  );
  const entryKey =
    current?.segment === root?.segment ? [e?.id, e?.rankedFor, e?.options.map((o) => o.id).join()].join("|") : null;
  useEffect(() => {
    if (!builder || !root || page !== "graph") return;
    const controller = new AbortController();
    void builder.build(
      root,
      depth,
      every,
      controller.signal,
      publish,
      current?.segment === root.segment ? e : undefined,
      shownRoute,
      root.segment === current?.segment ? activeRoute?.origin : undefined,
    );
    return () => controller.abort();
  }, [
    builder,
    root?.segment,
    root?.target,
    JSON.stringify(root?.sync),
    entryKey,
    depth,
    every,
    page,
    JSON.stringify(shownRoute),
    activeRoute?.origin,
  ]);
  useEffect(() => {
    if (!s || !builder || page !== "entries" || startEvent == null) return;
    const key = startEvent,
      cache = indices.get(s) ?? new Map<number, Entry[]>();
    indices.set(s, cache);
    if (cache.has(key)) {
      list(cache.get(key)!);
      return;
    }
    list(null);
    const controller = new AbortController();
    void startingPoints(builder, controller.signal, list).then((rows) => {
      if (!controller.signal.aborted) {
        cache.set(key, rows);
        list(rows);
      }
    });
    return () => controller.abort();
  }, [s, builder, page, startEvent]);
  const tip = shownRoute.at(-1)?.segment ?? root?.segment;
  const scrolledTip = useRef<number | null>(null);
  const userScrolledAt = useRef(0);
  useLayoutEffect(() => {
    if (tip == null) {
      scrolledTip.current = null;
      return;
    }
    const v = viewport.current,
      p = geometry.positions.get(tip);
    if (!v || !p) return;
    if (scrolledTip.current === tip) return;
    if (!follow && scrolledTip.current !== null && performance.now() - userScrolledAt.current < 5000) return;
    scrolledTip.current = tip;
    v.scrollTo(
      Math.max(0, p.x * zoom - v.clientWidth / 4),
      Math.max(0, (p.y + p.height / 2) * zoom - v.clientHeight / 2),
    );
  }, [tip, follow, graph, heights]);
  useEffect(() => {
    pin(null);
    setFollow(true);
    show("graph");
  }, [startEvent]);
  const previous = useRef(e?.id);
  useEffect(() => {
    if (previous.current && !e) {
      pin(null);
      setFollow(true);
      show("graph");
    }
    previous.current = e?.id;
  }, [e?.id]);
  function select(piece: Piece) {
    pin(piece);
    setFollow(false);
    show("graph");
  }
  function update(hops: Hop[]) {
    say("");
    if (current && s) live.act(() => setRoute(s, hops))();
  }
  function path(to: number) {
    if (source == null || !viewport.current) return null;
    const v = viewport.current;
    const visible = new Set(
      [...geometry.positions]
        .filter(
          ([, p]) =>
            (p.x + 208) * zoom > v.scrollLeft &&
            p.x * zoom < v.scrollLeft + v.clientWidth &&
            (p.y + p.height) * zoom > v.scrollTop &&
            p.y * zoom < v.scrollTop + v.clientHeight,
        )
        .map(([id]) => id),
    );
    return findPath(graph, [source, ...route.map((h) => h.segment)], to, visible, geometry.row);
  }
  function choose(id: number) {
    if (s && current?.segment === id && (s.phase === "paused" || s.phase === "stopped")) {
      live.act(() => s.playPause())();
      return;
    }
    if (s?.phase !== "playing") {
      const piece = graph.boxes.get(id);
      if (piece) start(piece);
      return;
    }
    if (source === id) return update([]);
    const chosen = route.findIndex((h) => h.segment === id);
    if (chosen >= 0) return update(route.slice(0, chosen + 1));
    const p = path(id);
    if (!p) {
      const piece = graph.boxes.get(id);
      if (piece) start(piece);
      return;
    }
    setFollow(true);
    update([
      ...route.slice(0, p.anchor === source ? 0 : route.findIndex((h) => h.segment === p.anchor) + 1),
      ...p.links.map(({ segment, target, kind, sync }) => ({ segment, target, kind, sync })),
    ]);
  }
  function zoomTo(n: number, x?: number, y?: number) {
    const v = viewport.current,
      z = clampZoom(n);
    if (v) {
      const dx = x ?? v.clientWidth / 2,
        dy = y ?? v.clientHeight / 2;
      const left = ((v.scrollLeft + dx) * z) / zoom - dx,
        top = ((v.scrollTop + dy) * z) / zoom - dy;
      requestAnimationFrame(() => v.scrollTo(left, top));
    }
    scale(z);
    state.remember({ zoom: z });
  }
  function fit() {
    const v = viewport.current;
    if (v) zoomTo(Math.min(1, v.clientWidth / geometry.width, v.clientHeight / geometry.height));
  }
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  useEffect(() => {
    const v = viewport.current;
    if (!v) return;
    const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      const [a, b] = Array.from(event.touches);
      pinch.current = { distance: distance(a, b), zoom };
    };
    const touchMove = (event: TouchEvent) => {
      if (!pinch.current || event.touches.length !== 2) return;
      event.preventDefault();
      const [a, b] = Array.from(event.touches),
        r = v.getBoundingClientRect();
      zoomTo(
        (pinch.current.zoom * distance(a, b)) / Math.max(1, pinch.current.distance),
        (a.clientX + b.clientX) / 2 - r.left,
        (a.clientY + b.clientY) / 2 - r.top,
      );
    };
    const touchEnd = () => {
      pinch.current = null;
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const r = v.getBoundingClientRect();
        zoomTo(zoom * Math.exp(-event.deltaY * 0.01), event.clientX - r.left, event.clientY - r.top);
      }
    };
    v.addEventListener("wheel", wheel, { passive: false });
    v.addEventListener("touchstart", touchStart, { passive: true });
    v.addEventListener("touchmove", touchMove, { passive: false });
    v.addEventListener("touchend", touchEnd);
    v.addEventListener("touchcancel", touchEnd);
    return () => {
      v.removeEventListener("wheel", wheel);
      v.removeEventListener("touchstart", touchStart);
      v.removeEventListener("touchmove", touchMove);
      v.removeEventListener("touchend", touchEnd);
      v.removeEventListener("touchcancel", touchEnd);
    };
  }, [zoom, page]);
  const preview = point == null ? [] : (path(point)?.links ?? []);
  useEffect(() => {
    if (!s || point == null) return;
    const needs = preview.flatMap((l) => [
      ...Object.entries(l.inputs?.groups ?? {}).map(([id, v]) => ({
        group: Number(id),
        name: groupName(id, s.settings),
        value: v ?? 0,
        valueName: valueName(v, id, s.settings),
      })),
      ...Object.entries(l.inputs?.parameters ?? {}).map(([id, v]) => ({
        group: Number(id),
        name: groupName(id, s.settings),
        value: v ?? 0,
        valueName: String(v ?? 0),
      })),
    ]);
    const pointed = { index: e?.index ?? -1, id: "pathbuilder", when: "last", needs };
    live.pointed.value = pointed;
    return () => {
      if (live.pointed.peek() === pointed) live.pointed.value = null;
    };
  }, [point, graph, route.map((h) => h.segment).join()]);
  function start(piece: Piece) {
    if (!s) return;
    live.act(async () => {
      say("");
      const start = s.libraryStart(piece.segment, piece.sync);
      if (!start) return say("This start event cannot reach the selected song.");
      await s.begin({ ...start, sync: piece.sync });
      setFollow(true);
      show("graph");
    })();
  }
  const close = () => {
    state.open.value = false;
  };
  function toggleFollow() {
    if (follow && root) pin(root);
    setFollow(!follow);
    show("graph");
  }
  return (
    <FloatingWindow
      title="Pathbuilder"
      saved={state.saved}
      remember={state.remember}
      close={close}
      onKeyDown={(ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          if (removals.armed.peek()) removals.disarm();
          else if (route.length) update([]);
          else close();
          return;
        }
        if (ev.target instanceof HTMLInputElement || ev.ctrlKey || ev.metaKey || ev.altKey) return;
        if (ev.key.toLowerCase() === "p") close();
        else if (ev.key === "Backspace") update(route.slice(0, -1));
        else if (ev.key.toLowerCase() === "f") toggleFollow();
        else if (ev.key === "+" || ev.key === "=") zoomTo(zoom * 1.25);
        else if (ev.key === "-") zoomTo(zoom / 1.25);
        else if (ev.key === "0") fit();
        else if (ev.key === "1") zoomTo(1);
        else return;
        ev.preventDefault();
        ev.stopPropagation();
      }}
    >
      <div class={styles.content}>
        <Toolbar
          familyIds={familyIds}
          hasGraph={Boolean(root)}
          label={(id) => s?.label(id) ?? ""}
          selected={typeof mode === "number" ? mode : page}
          browse={destination => {
            show(destination);
            search(typeof destination === "number" ? (s?.label(destination) ?? "") : "");
          }}
          depth={depth}
          onDepth={(n) => {
            setDepth(n);
            state.remember({ depth: n });
          }}
          every={every}
          onEvery={(on) => {
            all(on);
            state.remember({ every: on });
            if (on && depth > 2) {
              setDepth(2);
              state.remember({ depth: 2 });
            }
          }}
          zoom={zoom}
          zoomTo={zoomTo}
          fit={fit}
          hasRoute={route.length > 0}
          clear={() => update([])}
        />
        {page !== "graph" ? (
          <div class={styles.list}>
            <h3>{page === "entries" ? "Likely starting points" : "Chains"}</h3>
            <input
              aria-label="Search"
              placeholder="Search"
              value={query}
              onInput={(ev) => search(ev.currentTarget.value)}
            />
            {page === "entries" ? (
              <EntryList entries={entries} query={query} every={every} select={select} />
            ) : (
              <ChainList index={index} query={query} select={select} start={start} />
            )}
          </div>
        ) : (
          <div
            ref={viewport}
            class={styles.viewport}
            onWheel={() => {
              userScrolledAt.current = performance.now();
            }}
            onPointerDown={(ev) => {
              if (ev.button !== 0 || ev.pointerType === "touch" || (ev.target as Element).closest("button")) return;
              drag.current = {
                x: ev.clientX,
                y: ev.clientY,
                left: ev.currentTarget.scrollLeft,
                top: ev.currentTarget.scrollTop,
              };
              ev.currentTarget.setPointerCapture(ev.pointerId);
            }}
            onPointerMove={(ev) => {
              const d = drag.current;
              if (d && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) {
                userScrolledAt.current = performance.now();
                ev.currentTarget.scrollTo(d.left + d.x - ev.clientX, d.top + d.y - ev.clientY);
              }
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            <div
              style={{ width: geometry.width * zoom + "px", height: geometry.height * zoom + "px", overflow: "hidden" }}
            >
              <div
                class={styles.layer}
                style={{
                  width: geometry.width + "px",
                  height: geometry.height + "px",
                  transform: "scale(" + zoom + ")",
                }}
              >
                <Links
                  graph={graph}
                  geometry={geometry}
                  preview={preview}
                  segmentName={(id) => s?.segmentName(id) ?? ""}
                />

                <Boxes
                  graph={graph}
                  geometry={geometry}
                  index={index}
                  route={shownRoute}
                  current={current}
                  root={root}
                  preview={preview}
                  select={select}
                  choose={choose}
                  hover={hover}
                />
              </div>
            </div>
          </div>
        )}
        <footer class={styles.footer}>
          Plays on ━ · Music event ●→ · Written transition → · Other way on ⇢ · Loop back ⤺
          <div role="status">
            {status ||
              routeStatus ||
              (route.length ? "Route · " + route.map((h) => s?.trackName(h.target, h.segment)).join(" → ") : "")}
          </div>
        </footer>
      </div>
    </FloatingWindow>
  );
}
