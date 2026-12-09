// The page's entry for the desktop app and the local catalog server: the
// state, the header on it, then the app. (The web player's entry is
// browser/start.ts, which does the same around picking an archive.)
import { createAppState } from "../state/app-state.ts";
import { mountShell } from "./shell/mount.ts";
import { start } from "./app.ts";

const state = createAppState();
mountShell(state);
start(state);
