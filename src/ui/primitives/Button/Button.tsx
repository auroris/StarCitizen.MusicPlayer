import type { ButtonHTMLAttributes } from "preact";
import * as styles from "./Button.module.css";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost";
  size?: "icon" | "tiny" | "row" | "standard" | "dialog" | "welcome";
  active?: boolean;
  class?: string;
}

// Composite controls use the same attributes on the native button they render.
export function buttonProps({ variant, size, active, class: local, type = "button", ...props }: Props = {}) {
  return {
    ...props,
    type,
    class: [styles.root, local].filter(Boolean).join(" "),
    "data-toggle": active == null ? undefined : "",
    "data-variant": variant,
    "data-size": size,
    "aria-pressed": props["aria-pressed"] ?? (props["aria-expanded"] == null ? active : undefined),
  };
}

export function Button(props: Props) {
  return <button {...buttonProps(props)} />;
}
