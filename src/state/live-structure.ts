// The Music Logic view's structure (session/view.ts structure()) as signals,
// part by part: a signal per top-level field, the entries' ids in order, and
// a signal per entry by its id. publish(next) writes only the parts that
// differ from what it last published (compared as JSON), in one batch, so a
// component that reads one part is drawn again only when that part changed.
import { batch, signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import type { LiveStructure } from "../../types/live.d.ts";

type Entry = LiveStructure["entries"][number];
type Field = Exclude<keyof LiveStructure, "entries">;

export function createLiveStructure() {
  const fields = new Map<Field, Signal<unknown>>();
  const texts = new Map<string, string>();
  const entries = new Map<string, Signal<Entry>>();
  const entryIds = signal<string[]>([]);
  const published = signal<LiveStructure | null>(null);

  const field = <K extends Field>(key: K) => {
    if (!fields.has(key)) fields.set(key, signal(published.peek()?.[key]));
    return fields.get(key) as ReadonlySignal<LiveStructure[K] | undefined>;
  };

  // Whether `value` differs from what was last published under `key`.
  function changed(key: string, value: unknown) {
    const text = JSON.stringify(value);
    if (texts.get(key) === text) return false;
    texts.set(key, text);
    return true;
  }

  function publish(next: LiveStructure) {
    batch(() => {
      for (const key of Object.keys(next) as (keyof LiveStructure)[]) {
        if (key === "entries") continue;
        if (!changed(key, next[key])) continue;
        const target = fields.get(key);
        if (target) target.value = next[key];
      }
      const ids = next.entries.map((e) => e.id);
      for (const e of next.entries) {
        if (!changed("entry:" + e.id, e)) continue;
        const target = entries.get(e.id);
        if (target) target.value = e;
        else entries.set(e.id, signal(e));
      }
      for (const id of entries.keys())
        if (!ids.includes(id)) {
          entries.delete(id);
          texts.delete("entry:" + id);
        }
      if (changed("entryIds", ids)) entryIds.value = ids;
      published.value = next;
    });
  }

  return {
    field,
    entryIds: entryIds as ReadonlySignal<string[]>,
    /** The entry `id`'s signal; undefined once it left the log. */
    entry: (id: string) => entries.get(id) as ReadonlySignal<Entry> | undefined,
    /** The whole structure as last published (changes on every publish that changed anything). */
    published: published as ReadonlySignal<LiveStructure | null>,
    publish,
  };
}
export type LiveStructureStore = ReturnType<typeof createLiveStructure>;
