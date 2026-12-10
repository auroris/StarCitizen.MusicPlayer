// The catalog gate on a made-up web host that waits for an archive (with
// one to reopen), and the state to move it along from the spec.
import "../../styles/index.css";
import { signal } from "@preact/signals";
import { show, record } from "../../testing/page.tsx";
import { AppContext } from "../../app-context.ts";
import { createAppState } from "../../../state/app-state.ts";
import { CatalogGate } from "./CatalogGate.tsx";

const reopenName = signal<string | null>("Data.p4k"), busy = signal(false);
const state = createAppState({
  host: {
    kind: "web",
    loadCatalog: () => new Promise(() => {}),
    pickArchive: {
      pick: (choose) => (record("pick")(), choose()),
      open: (file) => record("open")(file.name),
      setChooser: (choose) => record("chooser")(Boolean(choose)),
      reopenName,
      reopen: () => (record("reopen")(), (reopenName.value = null)),
      busy,
    },
    versions: { manage: true },
  },
});
state.catalog.needArchive();
declare global { interface Window { state: typeof state; busy: typeof busy } }
Object.assign(window, { state, busy });
show(
  <AppContext.Provider value={state}>
    <section id="desk"><CatalogGate><p>The Library</p></CatalogGate></section>
  </AppContext.Provider>,
);
