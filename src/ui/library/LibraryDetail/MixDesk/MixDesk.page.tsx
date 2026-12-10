// The mixer desk with two layers and the master, on a made-up mix kept the
// way the library store keeps it. `window.peaks` sets what the meters read.
import "../../../styles/index.css";
import { signal } from "@preact/signals";
import { show, record } from "../../../testing/page.tsx";
import { deskModel } from "./model.ts";
import { MixDesk } from "./MixDesk.tsx";
import type { MeterKey } from "../actions.ts";

declare global { interface Window { peaks: Partial<Record<MeterKey, number>> } }
window.peaks = {};
const draft = { custom: false, levels: {} as Record<number, number>, takes: {}, mutes: [] as number[], master: 0 };
const solos = new Set<number>(), news = signal(0);
const edit = (name: string, change: () => void) => (...args: unknown[]) => {
  record(name)(...args);
  draft.custom = true;
  change();
  news.value++;
};
const actions = {
  level: (id: number | null, db: number) => edit("level", () => (id === null ? (draft.master = db) : (draft.levels[id] = db)))(id, db),
  release: (id: number | null) => edit("release", () => id !== null && delete draft.levels[id])(id),
  take: (id: number, take: number) => edit("take", () => {})(id, take),
  mute: (id: number) => edit("mute", () => (draft.mutes = draft.mutes.includes(id) ? [] : [id]))(id),
  solo: (id: number) => edit("solo", () => (solos.has(id) ? solos.delete(id) : solos.add(id)))(id),
};
const Fixture = () => {
  void news.value;
  const strips = deskModel([1, 2], draft, solos, {}, (id) => -id, (index) => (index ? [20, 21] : [10]));
  return (
    <MixDesk strips={strips} custom={draft.custom} actions={actions} onMoved={() => window.frameClock.wake()}
      readLayer={(id) => ({ db: draft.levels[id] ?? -id, manual: Object.hasOwn(draft.levels, id), setting: draft.levels[id] ?? -id })}
      peak={(key) => window.peaks[key] ?? 0} />
  );
};
show(<Fixture />);
