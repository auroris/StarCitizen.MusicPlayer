import { list } from "./wwise.js";
import { spaced, valueLabel } from "./value-names.js";
// Re-exported for the modules that still import them from here.
export { spaced, valueLabel };

// The location group of recordings the game plays only in part, tied to no
// place.
export const OTHER_MUSIC = "Other music";
// The location group of recordings that sound objects play and no event or
// music segment reaches: the game's ambience (room tones, drones, machines),
// kept because a music bank's mixer holds them.
export const AMBIENCE = "Ambience";
// Groups that "All locations" leaves out: shown only when picked.
export const SET_APART = [OTHER_MUSIC, AMBIENCE];
// Values nearly every path passes through, so they tell entries apart poorly.
const ROUTINE = new Set([
  "pu",
  "none",
  "cutscene inactive",
  "mission active",
  "mission inactive",
  "local player alive",
]);
// Wwise picks music by walking switch containers from the top of the
// hierarchy. The switch values that lead to an object describe it better than
// the event that last set one of them: "Nyx System · Prelude · Combat".
export function switchPathNames(nodes, names) {
  const trees = new Map();
  function tree(id) {
    if (!trees.has(id)) {
      const rows = [],
        groups = list(nodes[id].pArguments?.AkGameSync).map((a) => a.ulGroup);
      const walk = (level, chain) => {
        for (const x of list(level.Node)) {
          const next = chain ? [...chain, x.key] : [];
          if (x.audioNodeId) rows.push({ node: x.audioNodeId, values: next });
          if (x.pNodes) walk(x.pNodes, next);
        }
      };
      if (nodes[id].AkDecisionTree) walk(nodes[id].AkDecisionTree.pNodes, null);
      trees.set(id, { groups, rows });
    }
    return trees.get(id);
  }
  const used = (rows, i) =>
    new Set(rows.map((r) => r.values[i]).filter((v) => v !== undefined));
  // `full` keeps the routine and fallback values too, for telling apart
  // entries whose short names come out the same.
  return (id, full = false) => {
    const steps = [],
      seen = new Set();
    for (
      let child = id, parent = nodes[id]?.parent?.[0];
      nodes[parent] && !seen.has(parent);
      child = parent, parent = nodes[parent].parent?.[0]
    ) {
      seen.add(parent);
      steps.unshift([parent, child]);
    }
    const labels = new Map();
    for (const [parent, child] of steps) {
      const { groups, rows } = tree(parent),
        mine = rows.filter((r) => r.node === child);
      groups.forEach((group, i) => {
        const values = used(mine, i);
        // "0" is the fallback branch; a value set shared by every child of
        // the container does not single this one out either.
        if (values.has("0") && !full) return;
        values.delete("0");
        if (!values.size || values.size === used(rows, i).size) return;
        if (![...values].every((v) => Object.hasOwn(names, v) && typeof names[v] === "string")) return;
        const found = [
          ...new Set(
            [...values].map((v) => valueLabel(names[v], names[group] ?? "")),
          ),
        ].filter((text) => full || !ROUTINE.has(text.toLowerCase()));
        let text = found.join("/");
        if (found.length > 2) {
          // "Combat 1" to "Combat 4" read as "Combat"; unrelated values are dropped.
          const words = found.map((f) => f.split(" "));
          let shared = 0;
          while (
            words.every((w) => w[shared] && w[shared] === words[0][shared])
          )
            shared++;
          text = words[0].slice(0, shared).join(" ");
        }
        // A deeper container that asks again gives the more specific answer.
        labels.delete(group);
        if (text) labels.set(group, text);
      });
    }
    return [...new Set(labels.values())];
  };
}
const LOCATIONS = [
  "Nyx",
  "Pyro",
  "Stanton",
  "Levski",
  "ArcCorp",
  "Orison",
  "Lorville",
  "Area18",
  "New Babbage",
];
const locationsIn = (text) =>
  LOCATIONS.filter((s) =>
    text.toLowerCase().replaceAll("_", " ").includes(s.toLowerCase()),
  );

export function buildLibrary(events, segments, nodes, media, names) {
  const pathLabels = names ? switchPathNames(nodes, names) : () => [];
  // How well each kind of name describes an entry; a better one replaces a worse one.
  const RANK = { play: 4, stinger: 3, path: 2, branch: 1 };
  const entries = new Map(),
    coveredSegments = new Set(),
    coveredMedia = new Set();
  const cache = new Map();
  // Silent recordings are timing filler: a segment or sound made only of them
  // drives game logic and is not something to listen to.
  const audible = (id) => Object.hasOwn(media, id) && media[id] && !media[id].silent;
  function parts(id, visiting = new Set()) {
    if (cache.has(id)) return cache.get(id);
    if (visiting.has(id)) return [];
    visiting.add(id);
    const segment = segments.get(id),
      node = nodes[id];
    const found = new Set();
    if (segment) {
      if (
        segment.tracks.some((t) =>
          t.clips.some(
            (c) => audible(c.sourceID) && Number(c.fSrcDuration) > 0,
          ),
        )
      )
        found.add(id);
    } else if (node) {
      for (const child of node.children || [])
        for (const part of parts(child, visiting)) found.add(part);
      for (const m of node.media || []) if (audible(m)) found.add("part:" + m);
    }
    visiting.delete(id);
    const result = [...found];
    cache.set(id, result);
    return result;
  }
  function add(key, name, choices, locations, audio, kind = "play") {
    if (!choices.length && !audio) return;
    let entry = entries.get(key);
    if (entry && RANK[kind] > entry.rank) {
      entry.name = name;
      entry.rank = RANK[kind];
    }
    if (!entry) {
      entry = { id: key, name, choices, locations: new Set(), audio };
      // Kept off the listing: only naming needs these.
      Object.defineProperties(entry, {
        rank: { value: RANK[kind], writable: true },
        full: { value: null, writable: true },
      });
      entries.set(key, entry);
      for (const id of choices) {
        if (segments.has(id)) {
          coveredSegments.add(id);
          for (const t of segments.get(id).tracks)
            for (const c of t.clips) coveredMedia.add(c.sourceID);
        } else coveredMedia.add(id.slice(5));
      }
    }
    for (const location of locations) entry.locations.add(location);
  }
  function addRoot(root, name, locations, kind = "play") {
    const choices = parts(root);
    const key =
      nodes[root]?.type === "CAkSound" && choices.length === 1
        ? choices[0]
        : root;
    // An object reached only because an event set a switch is named for the
    // switch values that lead to it, when those can be read.
    const full =
        kind === "branch" && choices.length ? pathLabels(root, true) : [],
      short = full.length ? pathLabels(root) : [];
    const path = (short.length ? short : full).join(" · ");
    if (!path) return add(key, name, choices, locations, null, kind);
    // The event only set a switch, so where it is used says nothing here.
    add(key, path, choices, locationsIn(path), null, "path");
    const entry = entries.get(key);
    if (entry.name === path) entry.full = full;
  }
  for (const e of events) {
    const name = spaced(
      e.name.replace(
        /^(?:(?:MUS_Enter_Location|Play|ENVP|ENVA|MUS|Music|SetSwitch|Diegetic)_)+/i,
        "",
      ),
    );
    const locations = locationsIn(
      e.name + " " + (e.bindings || []).map((b) => b.path).join(" "),
    );
    if (e.audio) {
      add(e.audio, name, [], locations, e.audio);
      continue;
    }
    // What the event plays comes first, so it keeps the plain event name.
    const roots = new Map();
    for (const a of e.actions)
      if (a.type === "CAkActionPlay") roots.set(a.idExt, "play");
    for (const s of e.stingers)
      if (!roots.has(s.SegmentID)) roots.set(s.SegmentID, "stinger");
    for (const b of e.conditionalBranches)
      if (!roots.has(b.node)) roots.set(b.node, "branch");
    for (const [root, kind] of roots) addRoot(root, name, locations, kind);
    if (![...roots.keys()].some((r) => parts(r).length))
      for (const id of e.directMedia)
        if (audible(id)) add("part:" + id, name, ["part:" + id], locations);
  }
  // Retain music with no resolved event, including alternate takes in unnamed playlists.
  let unknown = 0;
  for (const [id] of segments)
    if (!coveredSegments.has(id) && parts(id).length) {
      const parent = nodes[id]?.parent?.[0];
      addRoot(
        nodes[parent]?.type === "CAkMusicRanSeqCntr" ? parent : id,
        "Untitled cue " + ++unknown,
        [],
        "branch",
      );
    }
  addAmbience(nodes, media, coveredMedia, audible, add);
  for (const id of Object.keys(media))
    if (!coveredMedia.has(id) && audible(id))
      add("part:" + id, "Recording " + id, ["part:" + id], []);
  // A switch can reach whole named cues. Leave their playable choices with
  // those cues, and use deeper switch labels for any remaining choices.
  const roots = new Set(entries.keys());
  for (const entry of [...entries.values()]) {
    if (nodes[entry.id]?.type !== "CAkMusicSwitchCntr") continue;
    const claimed = new Set(), visited = new Set();
    function collect(child) {
      if (visited.has(child) || child === entry.id) return;
      visited.add(child);
      if (roots.has(child)) {
        for (const id of parts(child)) claimed.add(id);
      } else {
        for (const id of nodes[child]?.children ?? []) collect(id);
      }
    }
    for (const child of nodes[entry.id].children ?? []) collect(child);
    const rootPath = pathLabels(entry.id).join(" · ");
    const groups = new Map();
    entry.choices = entry.choices.filter(id => {
      if (claimed.has(id) || (id !== entry.id && roots.has(id))) return false;
      const path = pathLabels(id).join(" · ");
      if (!path || path === rootPath || path === entry.name) return true;
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(id);
      return false;
    });
    if (!entry.choices.length) entries.delete(entry.id);
    for (const [path, choices] of groups) {
      add("path:" + entry.id + ":" + path, path, choices,
        new Set([...entry.locations, ...locationsIn(path)]), null, "path");
    }
  }
  // Entries that share a short switch path add the routine values that tell
  // them apart, and whatever still collides is numbered.
  const sameName = new Map();
  for (const entry of entries.values())
    if (entry.full)
      sameName.set(entry.name, [...(sameName.get(entry.name) ?? []), entry]);
  for (const group of sameName.values()) {
    if (group.length < 2) continue;
    const common = group
      .map((entry) => new Set(entry.full))
      .reduce((a, b) => new Set([...a].filter((label) => b.has(label))));
    for (const entry of group) {
      const short = entry.name.split(" · "),
        extra = entry.full.filter(
          (label) => !common.has(label) && !short.includes(label),
        );
      if (extra.length) entry.name += " · " + extra.join(" · ");
    }
  }
  const counts = new Map();
  for (const entry of entries.values()) {
    const count = (counts.get(entry.name) || 0) + 1;
    counts.set(entry.name, count);
    if (count > 1) entry.name += " (" + count + ")";
  }
  const cues = [...entries.values()];
  return cues.concat(underusedRecordings(cues, segments, nodes, media));
}

// Containers whose sounds are takes of one thing: one plays at a time, or
// all at once as layers. Their sounds are listed as one entry's variations.
const TAKES = new Set(["CAkRanSeqCntr", "CAkLayerCntr"]);

// A bank's name read as words, without a short capitals tag in front of it
// ("ENVP_RoomTone" is "Room Tone").
export const bankLabel = (bank) => spaced(String(bank ?? "").replace(/^[A-Z0-9]{2,5}_(?=.)/, "")) || "Ambience";

// Recordings that no event or music segment reaches, and that only sound
// objects play (never a music track), are ambience. Sounds that are takes of
// one container make one entry; each entry is named for the bank its sound
// is in and numbered within that name, in order of its first recording's id.
function addAmbience(nodes, media, covered, audible, add) {
  const players = new Map();
  for (const [id, node] of Object.entries(nodes))
    for (const m of node?.media ?? []) players.set(m, [...(players.get(m) ?? []), id]);
  const groups = new Map();
  for (const id of Object.keys(media)) {
    if (covered.has(id) || !audible(id)) continue;
    const owners = players.get(id) ?? [];
    if (!owners.length || owners.some((o) => nodes[o]?.type !== "CAkSound")) continue;
    const sound = owners[0],
      parent = nodes[sound].parent?.[0],
      key = TAKES.has(nodes[parent]?.type) ? parent : sound;
    if (!groups.has(key)) groups.set(key, { label: bankLabel(nodes[sound].bank), ids: [] });
    groups.get(key).ids.push(id);
  }
  const byNumber = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  const ordered = [...groups].map(([key, group]) => [key, { ...group, ids: group.ids.sort(byNumber) }])
    .sort(([, a], [, b]) => (a.label < b.label ? -1 : a.label > b.label ? 1 : byNumber(a.ids[0], b.ids[0])));
  const counts = new Map();
  for (const [key, { label, ids }] of ordered) {
    const number = (counts.get(label) ?? 0) + 1;
    counts.set(label, number);
    const choices = ids.map((id) => "part:" + id);
    add(choices.length === 1 ? choices[0] : key, label + " " + number, choices, [AMBIENCE]);
  }
}

function underusedRecordings(cues, segments, nodes, media) {
  const standalone = new Set(cues.flatMap(cue => cue.choices.filter(id => id.startsWith("part:"))));
  for (const node of Object.values(nodes))
    if (node.type === "CAkSound")
      for (const id of node.media ?? []) standalone.add("part:" + id);

  const cueNames = new Map();
  for (const cue of cues)
    for (const choice of cue.choices)
      if (!cueNames.has(choice)) cueNames.set(choice, cue.name);

  const usage = new Map();
  for (const segment of segments.values()) {
    for (const track of segment.tracks) {
      for (const clip of track.clips) {
        const id = clip.sourceID, recording = media[id];
        if (!recording || recording.silent || !(recording.durationSeconds >= 60) ||
            standalone.has("part:" + id)) continue;
        const start = Number(clip.fBeginTrimOffset);
        const end = Number(clip.fSrcDuration) + Number(clip.fEndTrimOffset);
        // Extended or ambiguous clips may loop through the source.
        if (!(start >= 0 && end >= start && end <= Number(clip.fSrcDuration))) {
          standalone.add("part:" + id);
          continue;
        }
        if (!usage.has(id)) usage.set(id, { ranges: [] });
        const item = usage.get(id);
        item.name ??= cueNames.get(segment.id);
        item.ranges.push([start, end]);
      }
    }
  }
  const result = [];
  for (const [id, { name, ranges }] of usage) {
    const key = "part:" + id, duration = media[id].durationSeconds;
    if (!name || standalone.has(key)) continue;
    let covered = 0, lastEnd = 0;
    for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
      covered += Math.max(0, end - Math.max(start, lastEnd));
      lastEnd = Math.max(lastEnd, end);
    }
    const usedSeconds = covered / 1000;
    if (usedSeconds > 0 && usedSeconds < duration * 0.5)
      result.push({ id: key, name: name + " · " + id, choices: [key],
        locations: new Set([OTHER_MUSIC]), sourceCueName: name, usedSeconds, duration });
  }
  return result;
}
