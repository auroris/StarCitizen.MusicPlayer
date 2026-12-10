// Game Inputs: when changes apply, the start event, the conditions and
// parameters the music uses (the rest behind "Show unused"), and Begin. A
// control in use is never moved or taken away under the listener, even
// when the music's needs change (useHeldList); the grid catches up once
// they are done with it.
import { useLive } from "../context.ts";
import { Segmented } from "../../../primitives/Segmented/Segmented.tsx";
import { useHeldList } from "../../../held-list/use-held-list.ts";
import { Condition } from "./Condition/Condition.tsx";
import { Parameter } from "./Parameter/Parameter.tsx";
import { TIMINGS, gameInputs, idleToggle, inputSig, type GameInput } from "./model.ts";
import { Button, buttonProps } from "../../../primitives/Button/Button.tsx";
import * as styles from "./Setup.module.css";

export function Setup({ class: placement, showIdle, onShowIdle }: { class: string; showIdle: boolean; onShowIdle(on: boolean): void }) {
  const { live, handlers, moving } = useLive();
  const f = live.structure.field;
  const phase = f("phase").value ?? "setup",
    warning = f("warning").value ?? null,
    starts = f("startEvents").value ?? [],
    start = f("startEvent").value,
    conditions = f("conditions").value ?? [],
    parameters = f("parameters").value ?? [];
  // The inputs the option pointed at in "Where next" would set.
  const would = new Map((live.pointed.value?.needs ?? []).map((n) => [n.group, n.valueName]));
  const { ref, rows } = useHeldList<GameInput, HTMLDivElement>(gameInputs(conditions, parameters), (x) => x.key, { sigOf: inputSig });
  const idle = idleToggle(conditions, showIdle);
  return (
    <section class={[styles.root, placement].join(" ")} aria-label="Game Inputs">
      <div class={styles.head}>
        <h2>Game Inputs</h2>
        {/* As in the Library: the game's values silence the piece, or some layers. */}
        <span class={styles.note} role="status" hidden={!warning}>{warning ?? ""}</span>
        <div class={styles.inline} hidden={phase === "setup"}>
          <span class={styles.label}>Changes apply</span>
          <Segmented label="Changes apply" options={TIMINGS} value={f("inputTiming").value ?? "now"} onPick={(when) => handlers.onInputTiming(when)} />
        </div>
        <label class={[styles.inline, styles.label].join(" ")} hidden={starts.length < 2}>
          Start
          <select aria-label="Start event" value={String(start)} onChange={(event) => handlers.onStartEvent(Number(event.currentTarget.value))}>
            {starts.map((e) => <option key={e.id} value={String(e.id)}>{e.name}</option>)}
          </select>
        </label>
        <Button size="tiny" hidden={idle.hidden} title="Conditions the music does not use right now"
          aria-expanded={showIdle} onClick={() => onShowIdle(!showIdle)}>{idle.text}</Button>
        <button {...buttonProps({ class: styles.begin, variant: "primary" })} hidden={phase !== "setup"} onClick={handlers.onBegin}>Begin</button>
      </div>
      <div ref={ref} role="group" aria-label="Game state and parameters" class={styles.conditions}>
        {rows.map(({ key, build, item, gone }) =>
          item.c ? (
            <Condition showIdle={showIdle} key={key + "|" + build} c={item.c} would={would.get(item.c.id) ?? ""} gone={gone} onChange={(value) => handlers.onCondition(item.c.id, value)} />
          ) : (
            <Parameter key={key + "|" + build} name={item.p.name} waiting={!!item.p.waiting} would={would.get(item.p.id) ?? ""} gone={gone}
              read={() => ({ ...item.p, actual: moving().parameters[item.p.id] })}
              onChange={(value, gesture) => handlers.onParameter(item.p.id, value, gesture)} />
          ),
        )}
      </div>
    </section>
  );
}
