import type { ComponentChildren } from "preact";
import * as styles from "./TransportPanel.module.css";

export function TransportPanel({ title, actions, children, label, sticky }: {
  title: ComponentChildren; actions: ComponentChildren; children: ComponentChildren;
  label?: string; sticky?: boolean;
}) {
  return (
    <div class={styles.root} data-sticky={sticky ? "" : undefined} role={label ? "group" : undefined} aria-label={label}>
      <div class={styles.head}>
        {title}
        <div class={styles.actions}>{actions}</div>
      </div>
      <div class={styles.deck}>{children}</div>
    </div>
  );
}
