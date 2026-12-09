// The page's entry for the desktop app, the local catalog server and the
// exported-catalog site: the desktop host where the preload bridge is there
// (the one place that asks), else the server's; then the state and the app.
// (The web player's entry is browser/start.ts.)
import { createAppState } from "../state/app-state.ts";
import { createDesktopHost } from "../hosts/desktop.ts";
import { createServerHost } from "../hosts/server.ts";
import { start } from "./app.ts";

const state = createAppState({ host: window.desktopMusic ? createDesktopHost() : createServerHost() });
start(state);
