// A tab list drawn as a segmented row: `value` is the tab shown, a click or
// Home, End and the arrows call `onPick`, and once the owner shows the tab
// picked by key, it takes the focus. Only the tab shown is in the tab order.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { tabStep } from "./model.ts";
import { buttonProps } from "../Button/Button.tsx";
import * as styles from "./Tabs.module.css";

export interface Tab<T extends string> { id: T; label: ComponentChildren }
interface Props<T extends string> {
  label: string;
  tabs: readonly Tab<T>[];
  value: T;
  class?: string;
  fill?: boolean;
  onPick: (id: T) => void;
}

export function Tabs<T extends string>({ label, tabs, value, class: className, fill, onPick }: Props<T>) {
  const list = useRef<HTMLDivElement>(null);
  const focusShown = useRef(false);
  useLayoutEffect(() => {
    if (!focusShown.current) return;
    focusShown.current = false;
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });
  return (
    <div ref={list} class={[styles.root, className].filter(Boolean).join(" ")} data-fill={fill ? "" : undefined} role="tablist" aria-label={label}>
      {tabs.map(({ id, label }, index) => {
        const shown = id === value;
        return (
          <button {...buttonProps({ class: styles.option })} key={id} role="tab" aria-selected={shown ? "true" : "false"}
            tabIndex={shown ? 0 : -1} onClick={() => onPick(id)}
            onKeyDown={(event) => {
              const next = tabStep(event.key, index, tabs.length);
              if (next === null) return;
              event.preventDefault();
              focusShown.current = true;
              onPick(tabs[next].id);
            }}>
            {label}
          </button>
        );
      })}
    </div>
  );
}
