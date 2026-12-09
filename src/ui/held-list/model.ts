// What a held list shows (use-held-list.ts): its rows, each an item under
// its key, and `gone` once the item left. While the listener is at work in
// the box (`held`), the rows shown before keep their order and their
// places: items still there take their new values, new ones go on the end,
// and those that went stay, marked gone. Otherwise the rows are the items,
// in order. `build` is the item's signature (sigOf) when its row was last
// made: a row whose signature changed is made afresh (draw it keyed by key
// and build), but not while held.
export interface HeldRow<Item> { key: string; item: Item; gone: boolean; build: string }

export function heldRows<Item>(before: readonly HeldRow<Item>[], items: readonly Item[], keyOf: (item: Item) => string, held: boolean, sigOf: (item: Item) => string = () => ""): HeldRow<Item>[] {
  if (!held) return items.map((item) => ({ key: keyOf(item), item, gone: false, build: sigOf(item) }));
  const now = new Map(items.map((item) => [keyOf(item), item]));
  const rows = before.map((row) =>
    now.has(row.key) ? { ...row, item: now.get(row.key)!, gone: false } : { ...row, gone: true },
  );
  const placed = new Set(before.map((row) => row.key));
  for (const [key, item] of now) if (!placed.has(key)) rows.push({ key, item, gone: false, build: sigOf(item) });
  return rows;
}
