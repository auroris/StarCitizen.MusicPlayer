// A message standing in for what is not there yet: a heading, a line, and
// what to do about it (`children`).
import type { ComponentChildren } from "preact";

export function EmptyState({ heading, text, children }: { heading: string; text: string; children?: ComponentChildren }) {
  return (
    <div class="empty-state">
      <h2>{heading}</h2>
      <p>{text}</p>
      {children}
    </div>
  );
}
