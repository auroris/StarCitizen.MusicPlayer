import { signal } from "@preact/signals";
import { show, record } from "../../testing/page.tsx";
import { Segmented } from "./Segmented.tsx";
import "./Segmented.css";

const view = signal("library"), kinds = signal<string[]>(["yours"]);
const pickedView = record("view"), pickedKinds = record("kinds");
const Fixture = () => (
  <>
    <Segmented label="View" value={view.value} options={[["library", "Library", "Browse"], ["live", "Music Logic"], ["off", "Off"]]}
      disabled={["off"]} onPick={(v) => { pickedView(v); view.value = v; }} />
    <Segmented label="Show" multiple value={kinds.value} options={[["yours", "Yours"], ["system", "System"]]}
      onPick={(v) => { pickedKinds(v); kinds.value = v; }} />
  </>
);
show(<Fixture />);
