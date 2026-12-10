import type { ComponentProps } from "preact";
import { Button, buttonProps } from "../../../primitives/Button/Button.tsx";
import { OptionKey } from "../OptionKey/OptionKey.tsx";
import * as styles from "./OptionButton.module.css";

type Props = Omit<ComponentProps<typeof Button>, "class" | "children"> & {
  label: string; number?: number; selected?: boolean; more?: boolean; arrive?: boolean;
};

export function OptionButton({ label, number, selected, more, arrive, ...props }: Props) {
  return (
    <button {...buttonProps({ ...props, class: styles.root })} data-more={more ? "" : undefined} data-arrive={arrive ? "" : undefined} aria-pressed={selected}>
      {number ? <OptionKey number={number} selected={selected} /> : null}
      {more ? label : <span class={styles.label}>{label}</span>}
    </button>
  );
}
