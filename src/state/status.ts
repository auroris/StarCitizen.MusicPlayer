// The status store: the status line's text. Each `say` is news, even when it
// repeats the last text, since other code (the catalog's loading, before the
// app's state exists) writes the same line.
import { computed, signal } from "@preact/signals-core";

export function createStatus() {
  const said = signal({ text: "" });
  return {
    said,
    text: computed(() => said.value.text),
    say(text: string) {
      said.value = { text };
    },
  };
}
export type Status = ReturnType<typeof createStatus>;
