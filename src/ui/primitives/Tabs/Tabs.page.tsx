import { signal } from "@preact/signals";
import { show, record } from "../../testing/page.tsx";
import { Tabs } from "./Tabs.tsx";

const shown = signal<"a" | "b" | "c">("a");
const picked = record("tab");
const Fixture = () => (
  <Tabs label="Parts" value={shown.value} onPick={(id) => { picked(id); shown.value = id; }}
    tabs={[{ id: "a", label: "First" }, { id: "b", label: "Second" }, { id: "c", label: "Third" }]} />
);
show(<Fixture />);
