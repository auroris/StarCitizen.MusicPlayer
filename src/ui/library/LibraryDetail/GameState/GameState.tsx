// The game state while this segment plays: its state groups and game
// parameters. A change calls `onChange` with the whole new state; Reset
// calls `onReset` with the starting one. `read(id)` gives a parameter's
// value set and where the music is (gliding to it) on each frame.
import { useMemo } from "preact/hooks";
import type { PlayableSegment } from "../../../../../types/player.d.ts";
import type { GameSyncSettings } from "../../../../../types/catalog.js";
import type { GameSync, Nodes } from "../../../../audio/wwise.ts";
import { syncControls } from "../../../../audio/wwise.ts";
import { silenceAt, silenceNote } from "../../../../music-logic/advisor.ts";
import { clean } from "../../../primitives/ui.ts";
import { changedSync, defaultText, stateOptions } from "./model.ts";
import { Head } from "./Head/Head.tsx";
import { StateChoice } from "./StateChoice/StateChoice.tsx";
import { ParameterField } from "./ParameterField/ParameterField.tsx";
import * as styles from "./GameState.module.css";

interface Props {
  segment: PlayableSegment;
  nodes: Nodes;
  settings?: Partial<GameSyncSettings>;
  sync: GameSync;
  baseline?: GameSync;
  custom: boolean;
  read: (id: number) => { value: number; actual: number };
  onChange: (sync: GameSync) => void;
  onReset: (sync: GameSync) => void;
  playInMusicLogic?: { can: (sync: GameSync) => boolean; onPlay: () => void };
}

export function GameState({ segment, nodes, settings, sync, baseline, custom, read, onChange, onReset, playInMusicLogic }: Props) {
  const { groups, parameters } = useMemo(() => syncControls(segment, nodes, settings), [segment, nodes, settings]);
  const current = { groups: sync.groups ?? {}, parameters: sync.parameters ?? {} };
  const change = (kind: "groups" | "parameters", id: number, value: number | undefined) => onChange(changedSync(current, kind, id, value));
  return (
    <div class={styles.root}>
      <Head note={silenceNote(silenceAt(segment, nodes, current, settings))} noteHidden={custom}
        playInMusicLogic={playInMusicLogic && { hidden: !playInMusicLogic.can(current), onPlay: playInMusicLogic.onPlay }}
        onReset={() => onReset(structuredClone(baseline ?? { groups: {}, parameters: {} }))} />
      {(groups.length > 0 || parameters.length > 0) && (
        <div class={styles.fields}>
          {groups.map((group) => {
            const set = current.groups[group.id];
            return (
              <StateChoice key={group.id} name={group.name} label={clean(group.name)} value={String(set ?? "")}
                options={stateOptions(group.states, [set, baseline?.groups?.[group.id]], settings?.names, clean)}
                onPick={(value) => change("groups", group.id, value === "" ? undefined : Number(value))} />
            );
          })}
          {parameters.map((parameter) => (
            <ParameterField key={parameter.id} name={parameter.name} label={clean(parameter.name)}
              title={parameter.name + " · default " + defaultText(parameter.initial)}
              read={() => ({ ...parameter, ...read(parameter.id) })}
              onChange={(value) => change("parameters", parameter.id, value ?? undefined)} />
          ))}
        </div>
      )}
    </div>
  );
}
