import { parameterSlider } from "./ui/parameter-slider.js";
import { el, button, clean } from "./ui.js";
import { syncControls } from "./wwise.js";
import { silenceAt, silenceNote } from "./music-advisor.js";

const trim = (value) => String(Number(value.toPrecision(4)));

// The controls for what the game changes while this segment plays: its state
// groups and game parameters.
export function gameSyncView(
  segment,
  {
    nodes,
    settings,
    sync,
    baseline,
    custom,
    onChange,
    onReset,
    registerParameter,
    onPlayInMusicLogic,
    canPlayInMusicLogic = () => Boolean(onPlayInMusicLogic),
  },
) {
  const { groups, parameters } = syncControls(segment, nodes, settings);
  let current = sync;
  const canPlay = () => Boolean(onPlayInMusicLogic && canPlayInMusicLogic(current));
  const panel = el("div", "", "game-sync"),
    note = el("span", "", "game-sync-note");
  function setCustom(active) {
    note.hidden = Boolean(active);
  }
  setCustom(custom);
  const playLiveBtn = onPlayInMusicLogic
    ? button("Play in Music Logic", onPlayInMusicLogic)
    : null;
  function describe() {
    if (playLiveBtn) playLiveBtn.hidden = !canPlay();
    note.textContent = silenceNote(silenceAt(segment, nodes, current, settings));
  }
  function change(kind, id, value) {
    const next = {
      groups: { ...current.groups },
      parameters: { ...current.parameters },
    };
    if (value === undefined) delete next[kind][id];
    else next[kind][id] = value;
    current = next;
    describe();
    onChange(next);
  }
  const head = el("div", "", "game-sync-head");
  const title = el("strong", "Game state");
  title.title =
    "States and game parameters the game sets while this music plays";
  const reset = button("Reset", () => {
    current = structuredClone(baseline ?? { groups: {}, parameters: {} });
    onReset(current);
  });
  reset.title = "Restore the starting game state and original mix";
  head.append(title, note);
  if (playLiveBtn) head.append(playLiveBtn);
  head.append(reset);
  panel.append(head);
  const fields = el("div", "", "game-sync-fields");
  for (const group of groups) {
    const wrap = el("label", clean(group.name), "choice"),
      input = el("select");
    wrap.title = group.name;
    input.setAttribute("aria-label", group.name);
    input.add(new Option("None", ""));
    for (const [id, name] of group.states)
      input.add(new Option(clean(name), id));
    // A state these layers have no setting for still shows when it is set.
    const set = current.groups[group.id];
    if (set && !group.states.some(([id]) => id === set))
      input.add(
        new Option(clean(settings?.names?.[set] ?? "State " + set), set),
      );
    input.value = set ?? "";
    input.onchange = () => change("groups", group.id, input.value || undefined);
    wrap.append(input);
    fields.append(wrap);
  }
  for (const parameter of parameters) {
    const wrap = el("label", clean(parameter.name), "choice");
    wrap.title = parameter.name + " · default " + trim(parameter.initial);
    const slider = parameterSlider({ ...parameter, value: current.parameters[parameter.id] ?? parameter.initial },
      target => change("parameters", parameter.id, target ?? undefined));
    registerParameter?.(parameter.id, (value, actual) => slider.update({ ...parameter, value }, actual));
    wrap.append(slider.input, slider.value);
    fields.append(wrap);
  }
  if (fields.childNodes.length) panel.append(fields);
  describe();
  return { root: panel, setCustom };
}
