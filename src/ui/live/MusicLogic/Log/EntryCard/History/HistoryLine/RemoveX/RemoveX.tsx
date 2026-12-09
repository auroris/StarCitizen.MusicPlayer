// The × on the listener's own history lines (removal.ts says what it does).
import type { LiveLine, RemovalTrial } from "../../../../../../../../../types/live.d.ts";
import { removeX } from "./model.ts";

export function RemoveX({ line, trial, armed, onPress, onPoint, onLeave, onTry, onBlur }: {
  line: LiveLine; trial: RemovalTrial | null | undefined; armed: boolean;
  onPress(): void; onPoint(): void; onLeave(): void; onTry(): void; onBlur(event: FocusEvent): void;
}) {
  const x = removeX(line, trial, armed);
  return (
    <button type="button" class={"live-line-x" + (x.warn ? " warn" : "") + (armed ? " armed" : "")}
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
