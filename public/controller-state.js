// Scheduler checkpoints contain musical time and catalog IDs. Audio buffers,
// voices, and absolute AudioContext times belong to the current playback only.
const cursorState = (c) => c && { spec: c.spec, count: c.count };
const itemId = (item) => item?.uid ?? null;

function laneState(lane, entry, origin) {
  const pending = lane.pending;
  const items = [...new Set([...lane.items, ...(pending?.items ?? []),
    lane.cur, lane.next, lane.bridge, lane.finish, pending?.boundary.item].filter(Boolean))];
  return {
    root: lane.root, target: lane.target, steps: lane.steps, ahead: lane.ahead,
    lastExits: [...lane.lastExits],
    stingerUntil: [...lane.stingerUntil].filter(([, t]) => t > origin)
      .map(([id, t]) => [id, t - origin]),
    cursor: cursorState(lane.cursor), initialInput: lane.initialInput,
    protectOpening: lane.protectOpening, afterFinish: lane.afterFinish,
    floating: lane.floating && { segment: lane.floating.segment.id, takes: lane.floating.load.takes },
    cur: itemId(lane.cur), next: itemId(lane.next), bridge: itemId(lane.bridge),
    finish: itemId(lane.finish), active: lane.items.map(itemId),
    items: items.map((i) => ({
      id: i.uid, segment: i.segment.id, takes: i.load.takes, kind: i.kind,
      origin: i.origin - origin, start: i.start - origin, stop: i.stopAt - origin,
      fadeOutAt: i.fadeOutAt == null ? undefined : i.fadeOutAt - origin,
      playlistFade: !!i.playlistFade,
      entryAt: i.entryAt - origin, fresh: i.fresh, repeat: i.repeat, fromCursor: i.fromCursor,
      cues: i.cues.map((q) => ({ ...q, at: q.at - origin })),
      points: i.points.map(([t,v,j]) => [t - origin,v,j]), sync: i.sync,
      then: items.includes(i.then) ? i.then.uid : null, host: itemId(i.host), entryIndex: i.entryRef?.index, ownerOrigin: i.entryRef && i.entryRef.anchor - origin, recordKey: i.recordKey,
    })),
    pending: pending && {
      historyIndex: entry.history?.indexOf(pending.history),
      target: pending.target, name: pending.name, sync: pending.sync, filter: pending.filter,
      cursor: cursorState(pending.cursor), firstId: pending.firstId, ruleSource: pending.ruleSource, ruleDest: pending.ruleDest,
      items: pending.items.map(itemId), start: pending.startAt - origin,
      boundary: pending.boundary.at - origin, source: itemId(pending.boundary.item),
      cue: pending.boundary.cue?.id, fallback: pending.boundary.fallback,
      dest: pending.dest?.id, bridge: pending.bridge?.segment.id,
    },
  };
}

export function captureScheduler(c, entry) {
  const origin = entry.anchor;
  return {
    lanes: c.lanes.map((lane) => laneState(lane, entry, origin)),
    delayed: c.delayed.map((d) => ({ ...d, due: d.due - origin })),
    sequences: [...c.sequences], locked: entry.locked, applied: entry.applied,
    before: entry.before, holding: entry.holding,
  };
}

export function restoreScheduler(c, state, entry, origin, seconds, ruleFor, plain) {
  const cursor = (saved) => saved && c.rebuild(saved.spec, saved.count);
  entry.anchor = origin;
  Object.assign(entry, { locked: state.locked, applied: state.applied,
    before: state.before, holding: state.holding, lead: null });
  // Delayed stingers due before the seek position are skipped like cues;
  // delayed state and lane changes still fire, so the game ends up as heard.
  c.delayed = state.delayed.filter((d) => d.effect.kind !== "trigger" || d.due >= seconds - 1e-6)
    .map((d) => ({ ...d, due: origin + d.due }));
  for (const s of state.lanes) {
    c.startLane(s.root);
    const lane = c.lanes.at(-1);
    Object.assign(lane, { target: s.target, steps: s.steps, ahead: [...s.ahead],
      lastExits: new Map(s.lastExits),
      stingerUntil: new Map((s.stingerUntil ?? []).map(([id, t]) => [id, origin + t])),
      cursor: cursor(s.cursor), initialInput: s.initialInput,
      protectOpening: s.protectOpening, afterFinish: s.afterFinish });
    if (s.floating) {
      const segment = c.segments.get(s.floating.segment);
      lane.floating = { segment, load: c.load(segment, s.floating.takes) };
    }
    const items = new Map();
    for (const data of s.items) {
      const segment = c.segments.get(data.segment);
      const item = c.item(lane, segment, { anchor: origin + data.entryAt,
        at: data.entryAt - data.origin, from: origin + data.start,
        kind: data.kind, load: c.load(segment, data.takes) });
      Object.assign(item, { stopAt: origin + data.stop, fresh: data.fresh,
        fadeOutAt: data.fadeOutAt == null ? undefined : origin + data.fadeOutAt,
        repeat: data.repeat, fromCursor: data.fromCursor, sync: data.sync,
        // Cues between the checkpoint and the seek position are skipped, as
        // a piece started part-way skips them.
        cues: data.cues.map((q) => ({ ...q, at: origin + q.at }))
          .filter((q) => q.at >= origin + seconds - 1e-6),
        points: data.points.map(([t,v,j]) => [origin+t,v,j]),
        entryRef: c.entries[data.entryIndex], recordKey: data.recordKey });
      if (item.entryRef && item.entryRef !== entry && Number.isFinite(data.ownerOrigin)) {
        item.entryRef.anchor = origin + data.ownerOrigin;
        if (item.recordKey === "main") item.entryRef.main = item;
      }
      items.set(data.id, item);
    }
    for (const data of s.items)
      Object.assign(items.get(data.id), { then: items.get(data.then), host: items.get(data.host) });
    lane.items = s.active.map((id) => items.get(id));
    for (const key of ["cur","next","bridge","finish"]) lane[key] = items.get(s[key]) ?? null;
    if (lane.cur && lane.next && s.items.find(i => i.id === s.next)?.playlistFade)
      lane.next.playlistFade = ruleFor(lane.cur.segment.id, lane.next.segment.id, c.nodes)?.a;
    if (lane === c.music() && lane.cur) {
      entry.main = lane.cur;
      const resumeAt = Math.max(lane.cur.start, origin + seconds);
      lane.cur.start = resumeAt;
      lane.cur.offset = resumeAt - lane.cur.origin;
      const old = entry.records.get("main");
      if (old) lane.cur.base = { offset: old.offset, points: old.points };
    }
    const p = s.pending;
    if (p) {
      const source = items.get(p.source);
      const found = p.dest && ruleFor(p.ruleSource, p.ruleDest, c.nodes);
      const planned = p.items.map((id) => items.get(id));
      lane.pending = { ...p, history: entry.history?.[p.historyIndex], historyOrigin: origin, cursor: cursor(p.cursor), items: planned,
        dest: c.segments.get(p.dest), destLoad: planned.at(-1)?.load,
        startAt: origin + p.start, a: found?.a ?? plain.a, b: found?.b ?? plain.b,
        notes: [], boundary: { at: origin + p.boundary, item: source,
          cue: source?.marks.find((m) => m.id === p.cue), fallback: p.fallback },
        bridge: p.bridge && found?.rule?.AkMusicTransitionObject
          ? { segment: c.segments.get(p.bridge),
              obj: found.rule.AkMusicTransitionObject, load: planned[0].load }
          : null };
    }
  }
  c.sequences = new Map(state.sequences);
}
