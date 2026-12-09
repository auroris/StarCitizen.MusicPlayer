// The app's state, handed to every island through one context
// (docs/preact-refactor-plan.md 6.1). `island` renders a connected
// component into one of the page's containers with it.
// Components that read a signal's value are drawn again when it changes.
import "@preact/signals";
import { createContext, h, render, type ComponentChild } from "preact";
import { useContext } from "preact/hooks";
import type { AppState } from "../state/app-state.ts";

export const AppContext = createContext<AppState | null>(null);

export function useAppState() {
  const state = useContext(AppContext);
  if (!state) throw Error("No app state: render the island with island()");
  return state;
}

export function island(container: Element, state: AppState, child: ComponentChild) {
  render(h(AppContext.Provider, { value: state }, child), container);
}
