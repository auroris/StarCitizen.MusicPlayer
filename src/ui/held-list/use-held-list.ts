// useHeldList(items, keyOf): a list that holds still while the listener is
// at work in it (docs/preact-refactor-plan.md 6.4). Give `ref` to the box
// the rows are drawn in and draw `rows` keyed by their keys: while the
// pointer is over the box or pressed in it, one of its selects is open, or a
// key was pressed in it within the last `linger` ms, no row moves or goes
// (rows that went stay, `gone`, and new ones go on the end), and none is
// made afresh for a changed signature (`sigOf`; draw each keyed by its key
// and `build`). Once that has all ended, the list is drawn again in the
// items' order.
import { useLayoutEffect, useReducer, useRef } from "preact/hooks";
import { heldRows, type HeldRow } from "./model.ts";
import { watchUse } from "./watch-use.ts";

export function useHeldList<Item, Box extends HTMLElement = HTMLElement>(items: readonly Item[], keyOf: (item: Item) => string, { linger = 1500, sigOf }: { linger?: number; sigOf?: (item: Item) => string } = {}) {
  const ref = useRef<Box | null>(null);
  const use = useRef<ReturnType<typeof watchUse> | null>(null);
  const shown = useRef<HeldRow<Item>[]>([]);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const watch = (use.current = watchUse(ref.current, () => settle(undefined), linger));
    return () => {
      watch.dispose();
      use.current = null;
    };
  }, [linger]);
  const rows = (shown.current = heldRows(shown.current, items, keyOf, use.current?.busy ?? false, sigOf));
  return { ref, rows };
}
