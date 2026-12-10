// The history lines under a Music Logic entry, as the families shown let
// through. Pointing at one sets the store's pointed line (the ghost).
import { useEffect } from "preact/hooks";
import type { LiveLine } from "../../../../../../../types/live.d.ts";
import type { Signal } from "@preact/signals-core";
import type { Removals } from "../../../../removal.ts";
import { lineKey } from "../../../../view-model.ts";
import { HistoryLine } from "./HistoryLine/HistoryLine.tsx";
import { lineKeys } from "./model.ts";
import * as styles from "./History.module.css";

type Pointed = Signal<{ entry: string; key: string } | null>;

export function History({ entry, lines, removals, pointed, onSeek }: {
  entry: string; lines: readonly LiveLine[]; removals: Removals; pointed: Pointed; onSeek(at: number): void;
}) {
  const keys = lineKeys(lines);
  // A line pointed at that is no longer shown takes its ghost with it.
  useEffect(() => {
    const p = pointed.peek();
    if (p?.entry === entry && !keys.includes(p.key)) pointed.value = null;
  });
  useEffect(() => () => void (pointed.peek()?.entry === entry && (pointed.value = null)), [entry]);
  return (
    <ul class={styles.root} aria-label="Input changes, decisions and playback commands" hidden={!lines.length}>
      {lines.map((line, i) => (
        <HistoryLine key={keys[i]} id={entry + lineKey(line)} line={line} removals={removals} onSeek={onSeek}
          onPoint={(on) => {
            const mine = pointed.peek()?.entry === entry && pointed.peek()?.key === keys[i];
            if (on) pointed.value = { entry, key: keys[i] };
            else if (mine) pointed.value = null;
          }} />
      ))}
    </ul>
  );
}
