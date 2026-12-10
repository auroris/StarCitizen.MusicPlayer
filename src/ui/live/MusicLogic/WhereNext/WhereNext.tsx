// Music Logic's "Where next" window: every place the music can go from the
// piece it belongs to, as the decisions ahead allow, ranked the way the
// session ranks them. It floats over the log, follows the piece playing
// unless it was opened from another row, and stays open after a pick when
// "Keep open" is ticked. Open, pinned and the timing are the live store's;
// the filter, "Keep open" and where it was dragged are its own (the last
// two remembered).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { KeyedOption, LiveOption } from "../../../../../types/live.d.ts";
import { useLive } from "../context.ts";
import { Segmented } from "../../../primitives/Segmented/Segmented.tsx";
import { OptionRow } from "./OptionRow/OptionRow.tsx";
import { WHEN, clampTo, countText, emptyText, optionSections, shownIndex, windowKey } from "./model.ts";
import { Button } from "../../../primitives/Button/Button.tsx";
import { OptionButton } from "../OptionButton/OptionButton.tsx";
import * as styles from "./WhereNext.module.css";

export function WhereNext({ class: placement }: { class: string }) {
  const { live, handlers } = useLive();
  const { ways, timing, saved } = live.whereNext;
  const { open, pinned } = ways.value;
  const when = timing.value;
  const [query, setQuery] = useState("");
  const [keep, setKeep] = useState(!!saved.keep);
  const place = useRef(typeof saved.x === "number" && Number.isFinite(saved.x) && typeof saved.y === "number" && Number.isFinite(saved.y) ? { x: saved.x, y: saved.y } : null);
  const root = useRef<HTMLElement | null>(null),
    body = useRef<HTMLDivElement | null>(null),
    filter = useRef<HTMLInputElement | null>(null),
    pointing = useRef(false);
  const s = open ? live.structure.published.value : null;
  const entries = s?.entries ?? [];
  const index = shownIndex(entries, pinned),
    e = entries[index];
  const key = open ? windowKey(e, query) : "";

  // The entry it was opened from went: it follows playback again.
  useEffect(() => {
    if (open && pinned != null && e?.id !== pinned) live.whereNext.follow();
  });
  function point(option: LiveOption | null) {
    if (!option && !pointing.current) return;
    pointing.current = !!option;
    const p = option ? { index, id: option.id, when, needs: option.needs ?? [] } : null;
    live.pointed.value = p;
    handlers.onPoint(p && { index: p.index, id: p.id, when: p.when });
  }
  // New options, or closed: what was got ready for the old ones is let go,
  // and the row under the pointer, about to go, takes its leave with it.
  useEffect(() => {
    if (pointing.current) point(null);
    handlers.onConsider(null);
  }, [key]);
  // Kept on screen, where it was dragged or else at the bottom right.
  const settle = () => {
    const box = root.current;
    if (!box || box.hidden) return;
    const r = box.getBoundingClientRect(), view = box.ownerDocument.defaultView!;
    const at = place.current ?? { x: view.innerWidth - r.width - 20, y: view.innerHeight - r.height - 20 };
    const p = clampTo(at.x, at.y, r.width, r.height, view.innerWidth, view.innerHeight);
    box.style.left = p.x + "px";
    box.style.top = p.y + "px";
  };
  useLayoutEffect(() => {
    if (!open) return;
    settle();
    // Focus stays where it was, so the number keys go on picking.
    if (body.current) body.current.scrollTop = 0;
  }, [open]);
  useLayoutEffect(settle);
  useEffect(() => {
    addEventListener("resize", settle);
    return () => removeEventListener("resize", settle);
  }, []);

  const dismiss = () => live.whereNext.hide();
  const pick = (o: KeyedOption, quick: boolean) => {
    point(null);
    // Continue and Finish act on the piece as it is; only a change waits.
    handlers.onChoose(index, o.id, quick ? "soon" : when);
    live.whereNext.follow();
    if (!keep) dismiss();
  };
  const sections = optionSections(e?.options ?? [], query, e?.state === "current");
  const shown = sections.here.length + sections.elsewhere.length;
  const row = (o: KeyedOption) => (
    <OptionRow key={e!.id + o.id} o={o} selected={e?.selected === o.id}
      auditioning={s?.audition?.index === index && s.audition.id === o.id}
      onPick={() => pick(o, false)} onPoint={(on) => point(on ? o : null)}
      onAudition={() => handlers.onAudition(index, o.id, when)}
      onConsider={() => handlers.onConsider({ index, id: o.id, when })} />
  );
  return (
    <section ref={root} class={[styles.root, placement].join(" ")} role="dialog" aria-label="Where next" hidden={!open}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (query && event.target === filter.current) return setQuery("");
        dismiss();
      }}>
      <div class={styles.head}
        onPointerDown={(event) => {
          const box = root.current!, head = event.currentTarget;
          if (event.button !== 0 || (event.target as Element).closest("button")) return;
          const r = box.getBoundingClientRect(), dx = event.clientX - r.left, dy = event.clientY - r.top;
          head.setPointerCapture(event.pointerId);
          const move = (ev: PointerEvent) => {
            place.current = { x: ev.clientX - dx, y: ev.clientY - dy };
            settle();
          };
          const done = () => {
            head.removeEventListener("pointermove", move);
            head.removeEventListener("pointerup", done);
            head.removeEventListener("pointercancel", done);
            live.whereNext.remember({ ...place.current });
          };
          head.addEventListener("pointermove", move);
          head.addEventListener("pointerup", done, { once: true });
          head.addEventListener("pointercancel", done, { once: true });
        }}>
        <div class={styles.titles}>
          <h2>Where next</h2>
          <span role="note" aria-label="Options for" class={styles.from} title={e?.name ?? ""}>{e ? "from #" + (index + 1) + " · " + e.name : ""}</span>
        </div>
        <Button size="tiny" hidden={pinned == null || e?.state === "current"} title="Show the options of the piece playing"
          onClick={live.whereNext.follow}>Follow playback</Button>
        <Button size="icon" title="Close (Esc)" aria-label="Close" onClick={dismiss}>×</Button>
      </div>
      <input ref={filter} class={styles.filter} type="search" placeholder="Filter by music or game input" aria-label="Filter options"
        hidden={sections.total < 8 && !query} value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
      <div ref={body} class={styles.body}>
        <div class={styles.own}>
          {sections.own.map((o) => (
            <OptionButton key={e!.id + o.id} arrive label={o.label} number={o.key}
              selected={e?.selected === o.id} title={o.label + (o.detail ? " — " + o.detail : "")}
              onClick={() => pick(o, true)} onPointerEnter={() => point(null)} onFocus={() => point(null)} />
          ))}
        </div>
        <ol class={styles.list} aria-label="Fits where the music is" hidden={!sections.here.length}>{sections.here.map(row)}</ol>
        <h3 class={styles.divider} title="Changes that leave the current game mode, place or mission" hidden={!sections.elsewhere.length}>Elsewhere in the game</h3>
        <ol class={styles.list} aria-label="Elsewhere in the game" hidden={!sections.elsewhere.length}>{sections.elsewhere.map(row)}</ol>
        <p class={styles.empty} hidden={shown > 0}>{emptyText(e, sections.total)}</p>
      </div>
      <div class={styles.foot}>
        {/* When a pick takes effect: at the first point its rule allows, or
            held back so the piece plays up to its last one. */}
        <fieldset class={styles.timing}>
          <legend>Change</legend>
          <Segmented variant="timing" label="Change" options={WHEN} value={when} onPick={(v) => live.whereNext.setTiming(v === "last" ? "last" : "soon")} />
        </fieldset>
        <label class={styles.keep} title="Stay open after a pick and show the new options as the music moves">
          <input type="checkbox" checked={keep} onChange={(event) => {
            setKeep(event.currentTarget.checked);
            live.whereNext.remember({ keep: event.currentTarget.checked });
          }} />
          <span>Keep open</span>
        </label>
        <span role="status" aria-label="Option count" class={styles.count}>{countText(shown, sections.total)}</span>
      </div>
    </section>
  );
}
