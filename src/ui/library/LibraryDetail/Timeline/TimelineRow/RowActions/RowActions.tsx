// A layer's recordings: audition (▷), loop its embedded region (↻, where it
// has one) and export (↓) each.
import { Fragment } from "preact";
import type { Part } from "../../model.ts";
import { Button } from "../../../../../primitives/Button/Button.tsx";
import * as styles from "./RowActions.module.css";

interface Props {
  parts: Part[];
  onListen: (part: Part) => void;
  onLoop: (part: Part) => void;
  onExport: (part: Part) => void;
}

const Tiny = ({ text, label, title, onPress }: { text: string; label: string; title: string; onPress: () => void }) => (
  <Button size="tiny" title={title} aria-label={label} onClick={onPress}>{text}</Button>
);

export function RowActions({ parts, onListen, onLoop, onExport }: Props) {
  return (
    <div class={styles.root}>
      {parts.map((part) => (
        <Fragment key={part.sourceID}>
          <Tiny text="▷" title={`Audition ${part.sourceID}`} label={`Audition ${part.sourceID}`} onPress={() => onListen(part)} />
          {part.loops && <Tiny text="↻" title={`Loop embedded region (${part.sourceID})`} label={`Loop ${part.sourceID}`} onPress={() => onLoop(part)} />}
          <Tiny text="↓" title={`Download ${part.sourceID}`} label={`Download ${part.sourceID}`} onPress={() => onExport(part)} />
        </Fragment>
      ))}
    </div>
  );
}
