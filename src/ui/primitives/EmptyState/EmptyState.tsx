// A message standing in for what is not there yet: a heading, a line, and
// what to do about it (`children`).
import type { ComponentChildren } from "preact";
import * as styles from "./EmptyState.module.css";

export function EmptyState({ heading, text, children }: { heading: string; text: string; children?: ComponentChildren }) {
  return (
    <div class={styles.root}>
      <h2>{heading}</h2>
      <p>{text}</p>
      {children}
    </div>
  );
}
