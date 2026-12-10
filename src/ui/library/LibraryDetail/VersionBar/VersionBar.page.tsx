// The version bar for made-up cues of 1, 3 and 9 versions (`window.versions`),
// with history to go back to.
import "../../../styles/index.css";
import { signal } from "@preact/signals";
import { show, record } from "../../../testing/page.tsx";
import { describeVariations } from "../../../../catalog/variation-state.ts";
import type { PlayableSegment } from "../../../../../types/player.d.ts";
import { VersionBar } from "./VersionBar.tsx";

const versions = signal(3), open = signal("s1");
declare global { interface Window { versions: typeof versions } }
window.versions = versions;
const Fixture = () => {
  const choices = Array.from({ length: versions.value }, (_, i) => "s" + (i + 1));
  const items = describeVariations(choices, { resolve: (id) => ({ id, durationMs: 5000, tracks: [] }) as unknown as PlayableSegment });
  return (
    <VersionBar choices={choices} items={items} segmentId={open.value} paneOpen={false} paneTab="cue" sharedCount={2}
      history={{ canBack: true, canForward: false, onBack: () => record("back")(), onForward: () => record("forward")() }}
      onOpenPane={record("pane")} onSelect={(id) => { record("select")(id); open.value = String(id); }} />
  );
};
show(<Fixture />);
