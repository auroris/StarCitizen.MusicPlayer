// A gain fader's arithmetic: its range, what its readout says, and where a
// pointer drag snaps. Levels are in dB; `base` is the authored level.

export const formatDb = (db: number) => (db > 0 ? "+" : "") + Number(db).toFixed(1);
export const dbText = (db: number) => (Number.isFinite(db) ? formatDb(db) + " dB" : "−∞ dB");

export const faderMin = (base: number) => Math.min(-96, Math.floor(base * 2) / 2);
// Room above +12 dB for a base or a shown level that lies there.
export const faderMax = (base: number, shown = 0) => Math.max(12, base, Number.isFinite(shown) ? shown : 0);

// The background size that paints the fader up to `value`.
export const faderFill = (value: number, min: number, max: number) =>
  "4px " + (100 * (value - min) / (max - min)) + "%, 4px 100%";

// A pointer drag within 1 dB of unity lands on it; keys step freely.
export const snapToUnity = (db: number, pointer: boolean) => (pointer && Math.abs(db) <= 1 ? 0 : db);

export const resetHint = (base: number, resettable: boolean) =>
  resettable ? "Click to reset to " + formatDb(base) + " dB" : "";

// What the fader shows while the engine plays: the applied gain `db`, or the
// listener's own `setting` where they set one (`manual`), with the applied
// gain in the tooltip when the two differ.
export function faderReadout({ db, manual, setting, base, resettable }: { db: number; manual: boolean; setting: number; base: number; resettable: boolean }) {
  const applied = dbText(db);
  const text = manual ? formatDb(setting) + " dB" : applied;
  const hint = resetHint(base, resettable);
  return {
    text,
    shown: manual ? setting : db,
    highlighted: manual ? setting : base,
    title: manual && text !== applied ? ["Applied gain before master volume: " + applied, hint].filter(Boolean).join("\n") : hint,
  };
}
