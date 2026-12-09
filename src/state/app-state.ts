// The app's stores, built together (docs/preact-refactor-plan.md, section 6).
// Each store is a factory over its dependencies; nothing here is a module
// singleton, so a test builds its own.
import { prefs as createPrefs } from "./prefs.ts";
import { createPanes } from "./panes.ts";
import { createStatus } from "./status.ts";
import { createBrowse } from "./browse.ts";

export function createAppState({ prefs = createPrefs() }: { prefs?: ReturnType<typeof createPrefs> } = {}) {
  return {
    prefs,
    status: createStatus(),
    panes: createPanes(prefs),
    browse: createBrowse(),
  };
}
export type AppState = ReturnType<typeof createAppState>;
