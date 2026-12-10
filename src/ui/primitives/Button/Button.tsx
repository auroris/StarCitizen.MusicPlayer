import type { ButtonHTMLAttributes } from "preact";
import * as styles from "./Button.module.css";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost";
  size?: "icon" | "tiny";
  active?: boolean;
  class?: string;
}

export function Button({ variant, size, active, class: placement, type = "button", ...props }: Props) {
  return <button {...props} type={type} class={[styles.root, placement].filter(Boolean).join(" ")}
    data-toggle={active == null ? undefined : ""} data-variant={variant} data-size={size}
    aria-pressed={props["aria-pressed"] ?? (props["aria-expanded"] == null ? active : undefined)} />;
}
