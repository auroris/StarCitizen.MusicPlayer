// The index card: while an index is being made (the catalog store's
// `indexing`), what is being indexed, its stage, and a bar that eases
// towards the steps the indexer reports (catalog/index-progress.ts).
import { useLayoutEffect, useRef } from "preact/hooks";
import { effect } from "@preact/signals-core";
import { indexProgress } from "../../../../catalog/index-progress.ts";
import { useAppState } from "../../../app-context.ts";
import * as styles from "./IndexCard.module.css";

export function IndexCard() {
  const { catalog } = useAppState();
  const indexing = catalog.indexing.value;
  const bar = useRef<HTMLProgressElement | null>(null);
  const heading = indexing?.heading ?? null;
  // One bar's run per index: it starts with the card and stops when it goes.
  useLayoutEffect(() => {
    if (heading === null) return;
    const progress = indexProgress(bar.current!);
    progress.start();
    const off = effect(() => {
      const step = catalog.indexStep.value;
      if (step) progress.advance(step.step, step.done, step.total);
    });
    return () => (off(), progress.stop());
  }, [heading]);
  return (
    <div class={styles.root} hidden={!indexing}>
      <strong id="index-heading">{indexing?.heading}</strong>
      <span id="index-stage" class={styles.stage} role="status">{indexing?.stage}</span>
      <progress class={styles.progress} ref={bar} aria-labelledby="index-heading" aria-describedby="index-stage" />
    </div>
  );
}
