// What every entry shows first, before the catalog loads: the header, on
// the app's state. Host code then writes the status line and the shell store
// (docs/preact-refactor-plan.md 6.5), and the old views' status() calls
// reach the same store.
import "@preact/signals";
import { h } from "preact";
import type { AppState } from "../../state/app-state.ts";
import { island } from "../app-context.ts";
import { setStatusSink } from "../primitives/ui.ts";
import { Header } from "./Header/Header.tsx";

export function mountShell(state: AppState, doc = document) {
  setStatusSink(state.status.say);
  island(doc.querySelector("header")!, state, h(Header, null));
}
