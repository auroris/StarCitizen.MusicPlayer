// The web player's entry: its host (src/hosts/web.ts), which has an archive
// picked before there is music, then the state and the app.
import { createAppState } from "../src/state/app-state.ts";
import { createWebHost } from "../src/hosts/web.ts";
import { start } from "../src/ui/app.ts";

const state = createAppState({ host: createWebHost() });
start(state);
