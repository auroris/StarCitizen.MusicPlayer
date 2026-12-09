// Taking the listener's own lines out of the Music Logic log, by the line's
// key (its entry's id and lineKey()). Pointing at a line's × for ARM_DELAY
// ms, or focusing it, tries the removal first: one that changes the music
// warns, and takes a second click (`armed`, with what changes said under
// the line), given up after ARMED ms. Before that, the × of a line the
// music probably depends on (`required`) warns already; once tried, the
// trial alone decides, while the log stands (`logKey()`) and the line's
// `required` is the one tried. A change still held back is cancelled at
// once. Only one line is armed at a time, across the whole log.
import { signal, type ReadonlySignal } from "@preact/signals-core";
import type { LiveLine, RemovalTrial } from "../../../types/live.d.ts";
import { droppedNote, removeLabel } from "./view-model.ts";

export const ARM_DELAY = 150, // pointing at a × this long tries its removal
  ARMED = 4000; // a removal waiting for its second click goes after this long

export interface Tried { log: string; required: LiveLine["required"]; result: RemovalTrial | null }
type Timer = ReturnType<typeof globalThis.setTimeout>;

export function createRemovals({ trial, remove, cancelHeld, logKey, later = globalThis.setTimeout, cancel = globalThis.clearTimeout }: {
  trial(line: LiveLine): RemovalTrial | null; remove(line: LiveLine): void; cancelHeld(input: number): void;
  logKey(): string; later?: (fn: () => void, ms: number) => Timer; cancel?: (timer: Timer | undefined) => void;
}) {
  const armed = signal<{ key: string; note: string } | null>(null);
  const trials = signal<ReadonlyMap<string, Tried>>(new Map());
  const pointing = new Map<string, Timer>();
  let timer: Timer | undefined;

  // The trial that stands for line `key`, or null.
  function tried(key: string, line: LiveLine) {
    const t = trials.value.get(key);
    if (!t || t.log !== logKey()) return null;
    // Music playing on can make the line required after it was tried (a
    // piece entered since read what it set): the newer hint then stands.
    if (t.required !== line.required && armed.value?.key !== key) return null;
    return t;
  }
  // Asks the session what removing the line would change; null for a line
  // that names nothing to remove.
  function tryLine(key: string, line: LiveLine) {
    if (line.kind === "waiting" || !removeLabel(line)) return null;
    const t: Tried = { log: logKey(), required: line.required, result: trial(line) ?? null };
    trials.value = new Map(trials.peek()).set(key, t);
    return t.result;
  }
  function disarm() {
    if (!armed.peek()) return;
    cancel(timer);
    timer = undefined;
    armed.value = null;
  }
  function press(key: string, line: LiveLine) {
    if (line.kind === "waiting") return void (line.input != null && cancelHeld(line.input));
    if (armed.peek()?.key === key) {
      disarm();
      return void remove(line);
    }
    const t = tryLine(key, line);
    if (!t) return;
    if (!t.substantial) return void remove(line);
    disarm();
    timer = later(disarm, ARMED);
    armed.value = { key, note: t.note + (t.dropped ? " " + droppedNote(t.dropped) + "." : "") };
  }
  function stopPointing(key: string) {
    if (!pointing.has(key)) return;
    cancel(pointing.get(key));
    pointing.delete(key);
  }
  function pointAt(key: string, line: LiveLine) {
    stopPointing(key);
    pointing.set(key, later(() => {
      pointing.delete(key);
      tryLine(key, line);
    }, ARM_DELAY));
  }
  return {
    armed: armed as ReadonlySignal<{ key: string; note: string } | null>,
    tried,
    tryLine,
    press,
    disarm,
    pointAt,
    stopPointing,
    // The log changed under an armed line: its removal is given up.
    check(key: string) {
      if (armed.peek()?.key === key && trials.peek().get(key)?.log !== logKey()) disarm();
    },
    // A line no longer shown: nothing of it waits.
    forget(key: string) {
      stopPointing(key);
      if (armed.peek()?.key === key) disarm();
    },
    dispose() {
      for (const key of [...pointing.keys()]) stopPointing(key);
      disarm();
    },
  };
}
export type Removals = ReturnType<typeof createRemovals>;
