// The × on the listener's own history lines (removal.ts says what it does).
import type { LiveLine, RemovalTrial } from "../../../../../../../../../types/live.d.ts";
import { removeX } from "./model.ts";
import { buttonProps } from "../../../../../../../primitives/Button/Button.tsx";
import * as styles from "./RemoveX.module.css";

export function RemoveX({ line, trial, armed, onPress, onPoint, onLeave, onTry, onBlur }: {
  line: LiveLine; trial: RemovalTrial | null | undefined; armed: boolean;
  onPress(): void; onPoint(): void; onLeave(): void; onTry(): void; onBlur(event: FocusEvent): void;
}) {
  const x = removeX(line, trial, armed);
  return (
    <button {...buttonProps({ class: styles.root })} data-warn={x.warn ? "" : undefined} data-armed={armed ? "" : undefined}
      aria-label={x.label} title={x.title}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
      onMouseEnter={onPoint} onMouseLeave={onLeave} onFocus={onTry} onBlur={onBlur}>
      {x.text}
    </button>
  );
}
