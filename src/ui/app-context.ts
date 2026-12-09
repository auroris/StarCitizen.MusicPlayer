// The app's state, handed to every component through one context
// (docs/preact-refactor-plan.md 6.1): app.ts provides it around App.
// Components that read a signal's value are drawn again when it changes.
import "@preact/signals";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { AppState } from "../state/app-state.ts";

export const AppContext = createContext<AppState | null>(null);

export function useAppState() {
  const state = useContext(AppContext);
  if (!state) throw Error("No app state: render inside AppContext.Provider");
  return state;
}
