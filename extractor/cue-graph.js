import path from "node:path";
const suite = (name) => /^(MUS_|ENVP_Music|ENVA_Music|MXGS_)/i.test(name);
const list = (value) => (value == null ? [] : [].concat(value));
function collectBranches(branches, id, n) {
  if (!n.AkDecisionTree) return;
  const groups = list(n.pArguments?.AkGameSync).map((x) => x.ulGroup);
  function visit(tree, chain) {
    for (const x of list(tree.Node)) {
      const next = chain === null ? [] : [...chain, x.key];
      if (x.audioNodeId) {
        const conditions = groups
          .slice(0, next.length)
          .map((g, i) => [g, next[i]]);
        for (const [g, v] of conditions)
          if (v !== "0") {
            const key = g + "/" + v;
            if (!branches.has(key)) branches.set(key, []);
            branches.get(key).push({
              container: id,
              node: x.audioNodeId,
              conditions,
            });
          }
      }
      if (x.pNodes) visit(x.pNodes, next);
    }
  }
  visit(n.AkDecisionTree.pNodes, null);
}

function indexNodes(results) {
  const nodes = new Map(),
    music = new Set(),
    branches = new Map();
  // Archive path order breaks ties between duplicate definitions across banks.
  for (const { file, objects: bankObjects } of [...results].sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : 0,
  )) {
    const isMusicSuite = suite(path.posix.parse(file).name);
    for (const [id, n] of bankObjects) {
      if (isMusicSuite) music.add(id);
      // A container is written into every bank that uses it, each copy
      // listing only the children that bank holds, so the copies are combined.
      const known = nodes.get(id);
      let kept = !known || isMusicSuite ? n : known;
      if (known?.children || n.children) {
        const merged = [
          ...new Set([...(known?.children ?? []), ...(n.children ?? [])]),
        ];
        kept = {
          ...kept,
          children: merged,
          Children: {
            ulNumChilds: String(merged.length),
            ulChildID: merged.length === 1 ? merged[0] : merged,
          },
        };
      }
      nodes.set(id, kept);
    }
  }
  for (const [id, n] of nodes) collectBranches(branches, id, n);
  return { nodes, music, branches };
}
export function assembleCues(bindings, results) {
  const { nodes, music, branches } = indexNodes(results);
  const keep = new Set(music),
    events = [];
  for (const [id, names] of bindings) {
    const actions = [],
      conditionalBranches = [],
      direct = new Set(),
      seen = new Set(),
      visited = new Set();
    function descend(j) {
      if (seen.has(j) || !nodes.has(j)) return;
      seen.add(j);
      keep.add(j);
      const n = nodes.get(j);
      for (const m of n.media ?? []) direct.add(m);
      for (const c of n.children ?? []) descend(c);
    }
    function event(j) {
      if (visited.has(j)) return;
      visited.add(j);
      keep.add(j);
      for (const ai of nodes.get(j)?.actions ?? []) {
        keep.add(ai);
        const a = nodes.get(ai),
          type = a?.type ?? "unresolved",
          x = a?.action ?? {};
        actions.push({ id: ai, type, ...x });
        if (type === "CAkActionPlayEvent") event(x.idExt);
        if (type === "CAkActionPlay") descend(x.idExt);
        conditionalBranches.push(
          ...(branches.get(
            (x.ulSwitchGroupID ?? x.ulStateGroupID) +
              "/" +
              (x.ulSwitchStateID ?? x.ulTargetStateID),
          ) ?? []),
        );
      }
    }
    event(id);
    events.push({
      id,
      name: names[0].name,
      bindings: names,
      actions,
      directMedia: [...direct].sort(),
      conditionalBranches,
    });
  }
  const selected = [...nodes].filter(([id]) => keep.has(id)),
    objects = Object.fromEntries(selected),
    segments = [],
    stingers = new Map(),
    ids = new Set();
  for (const [id, n] of selected) {
    for (const m of n.media ?? []) if (m !== "0") ids.add(m);
    for (const s of list(n.pStingers?.CAkStinger)) {
      if (!stingers.has(s.TriggerID)) stingers.set(s.TriggerID, []);
      stingers.get(s.TriggerID).push({ container: id, ...s });
    }
    if (n.type === "CAkMusicSegment")
      segments.push({
        id,
        bank: n.bank,
        durationMs: Number(n.fDuration),
        markers: n.pArrayMarkers ?? {},
        tracks: (n.children ?? []).map((id) => {
          const tr = objects[id];
          return {
            id,
            trackType: tr?.eTrackType ?? null,
            clips: list(tr?.pPlaylist?.AkTrackSrcInfo),
          };
        }),
      });
  }
  for (const e of events)
    e.stingers = e.actions
      .filter((a) => a.type === "CAkActionTrigger")
      .flatMap((a) => stingers.get(a.idExt) ?? []);
  return { events, objects, segments, ids };
}
