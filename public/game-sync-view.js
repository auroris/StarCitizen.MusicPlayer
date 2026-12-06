import { el, button, clean } from "./ui.js";
import { ancestors, syncControls, syncDb } from "./wwise.js";

const SILENT = -90;
const trim = (value) => String(Number(value.toPrecision(4)));

// The controls for what the game changes while this segment plays: its state
// groups and game parameters. Returns null when nothing reaches the segment.
export function gameSyncView(
  segment,
  {
    nodes,
    settings,
    sync,
    baseline,
    custom,
    onChange,
    onPlayInMusicLogic,
    canPlayInMusicLogic = () => Boolean(onPlayInMusicLogic),
  },
) {
  const { groups, parameters } = syncControls(segment, nodes, settings);
  const hasControls = groups.length || parameters.length;
  let current = sync;
  const canPlay = () => Boolean(onPlayInMusicLogic && canPlayInMusicLogic(current));
  if (!hasControls && !canPlay()) return null;
  const panel = el("div", "", "game-sync"),
    note = el("span", "", "game-sync-note");
  note.hidden = Boolean(custom);
  const playLiveBtn = onPlayInMusicLogic
    ? button("Play in Music Logic", onPlayInMusicLogic)
    : null;
  const playing = (segment.tracks ?? []).filter((t) => t.clips.length);
  function describe() {
    if (playLiveBtn) playLiveBtn.hidden = !canPlay();
    const lineage = ancestors(segment.id, nodes).reduce(
      (sum, id) => sum + syncDb(id, nodes, current, settings),
      0,
    );
    const silent = playing.filter(
      (t) => syncDb(t.id, nodes, current, settings) <= SILENT,
    ).length;
    note.textContent =
      lineage <= SILENT
        ? "The game silences this cue at these values."
        : silent
          ? silent + " of " + playing.length + " layers silent at these values"
          : "";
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
    onChange(current, true);
  });
  reset.title = "Return every state and parameter to where the game starts";
  head.append(title, note);
  if (hasControls) head.append(reset);
  if (playLiveBtn) head.append(playLiveBtn);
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
    const wrap = el("label", clean(parameter.name), "choice"),
      input = el("input"),
      value = el("output");
    wrap.title = parameter.name + " · game default " + trim(parameter.initial);
    input.type = "range";
    input.min = parameter.min;
    input.max = parameter.max;
    input.step = "any";
    input.value = current.parameters[parameter.id] ?? parameter.initial;
    input.setAttribute("aria-label", parameter.name);
    value.textContent = trim(Number(input.value));
    input.oninput = () => {
      value.textContent = trim(Number(input.value));
      change("parameters", parameter.id, Number(input.value));
    };
    input.ondblclick = () => {
      input.value = parameter.initial;
      value.textContent = trim(parameter.initial);
      change("parameters", parameter.id, undefined);
    };
    wrap.append(input, value);
    fields.append(wrap);
  }
  panel.append(fields);
  describe();
  return panel;
}
