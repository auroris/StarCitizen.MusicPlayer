// Music Logic: an audio log. The top bar, Game Inputs, the log
// (newest entry first, each with its own seek bar and the choice of what
// follows) and the "Where next" window. Connected: everything it shows is
// the live store's (LiveContext), drawn part by part as the session's
// structure changes; positions and levels are drawn on the frame clock.
import { useEffect, useState } from "preact/hooks";
import { LiveContext, useLive, type LiveUI } from "./context.ts";
import { TopBar } from "./TopBar/TopBar.tsx";
import { Setup } from "./Setup/Setup.tsx";
import { Pathbuilder } from "./Pathbuilder/Pathbuilder.tsx";
import { Log } from "./Log/Log.tsx";
import { Announce } from "./Announce/Announce.tsx";
import { WhereNext } from "./WhereNext/WhereNext.tsx";
import * as styles from "./MusicLogic.module.css";

function Root() {
  const { live } = useLive();
  const phase = live.structure.field("phase").value ?? "setup";
  const empty = !live.structure.entryIds.value.length;
  const [showIdle, setShowIdle] = useState(false);
  // No entries, no options to show.
  useEffect(() => void (empty && live.whereNext.hide()), [empty]);
  return (
    <div class={styles.root} data-phase={phase}>
      <TopBar />
      <Setup class={styles.section} showIdle={showIdle} onShowIdle={setShowIdle} />
      {live.pathbuilder.open.value && <Pathbuilder />}
      <Log class={styles.section} />
      <Announce class={styles.section} />
      <WhereNext class={styles.section} />
    </div>
  );
}
export function MusicLogic(props: LiveUI) {
  return (
    <LiveContext.Provider value={props}>
      <Root />
    </LiveContext.Provider>
  );
}
