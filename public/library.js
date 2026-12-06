export function buildLibrary(events, segments, nodes, media) {
  const entries = new Map(),
    coveredSegments = new Set(),
    coveredMedia = new Set();
  const cache = new Map();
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
          t.clips.some((c) => media[c.sourceID] && Number(c.fSrcDuration) > 0),
        )
      )
        found.add(id);
    } else if (node) {
      for (const child of node.children || [])
        for (const part of parts(child, visiting)) found.add(part);
      for (const m of node.media || []) if (media[m]) found.add("part:" + m);
    }
    visiting.delete(id);
    const result = [...found];
    cache.set(id, result);
    return result;
  }
  function add(key, name, choices, locations, audio) {
    if (!choices.length && !audio) return;
    let entry = entries.get(key);
    if (!entry) {
      entry = { id: key, name, choices, locations: new Set(), audio };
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
  function addRoot(root, name, locations) {
    const choices = parts(root);
    const key =
      nodes[root]?.type === "CAkSound" && choices.length === 1
        ? choices[0]
        : root;
    add(key, name, choices, locations);
  }
  for (const e of events) {
    const name = e.name
      .replace(
        /^(?:(?:MUS_Enter_Location|Play|ENVP|ENVA|MUS|Music|SetSwitch|Diegetic)_)+/i,
        "",
      )
      .replaceAll("_", " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2");
    const context =
      e.name + " " + (e.bindings || []).map((b) => b.path).join(" ");
    const locations = [
      "Nyx",
      "Pyro",
      "Stanton",
      "Levski",
      "ArcCorp",
      "Orison",
      "Lorville",
      "Area18",
      "New Babbage",
    ].filter((s) =>
      context.toLowerCase().replaceAll("_", " ").includes(s.toLowerCase()),
    );
    if (e.audio) {
      add(e.audio, name, [], locations, e.audio);
      continue;
    }
    const roots = new Set([
      ...e.actions
        .filter((a) => a.type === "CAkActionPlay")
        .map((a) => a.idExt),
      ...e.conditionalBranches.map((b) => b.node),
      ...e.stingers.map((s) => s.SegmentID),
    ]);
    for (const root of roots) addRoot(root, name, locations);
    if (![...roots].some((r) => parts(r).length))
      for (const id of e.directMedia)
        if (media[id]) add("part:" + id, name, ["part:" + id], locations);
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
      );
    }
  for (const id of Object.keys(media))
    if (!coveredMedia.has(id))
      add("part:" + id, "Recording " + id, ["part:" + id], []);
  const counts = new Map();
  for (const entry of entries.values()) {
    const count = (counts.get(entry.name) || 0) + 1;
    counts.set(entry.name, count);
    if (count > 1) entry.name += " · " + count;
  }
  return [...entries.values()];
}
