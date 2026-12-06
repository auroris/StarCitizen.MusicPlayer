import { Player, list, timing, transition } from "./engine.js";
const $ = (s) => document.querySelector(s);
function el(tag, text = "", cls = "") {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(text, fn, cls = "") {
  const b = el("button", text, cls);
  b.onclick = () =>
    Promise.resolve()
      .then(fn)
      .catch((err) => status(err.message));
  return b;
}
function select(label, options, initial, change) {
  const wrap = el("label", label, "choice"),
    s = el("select");
  for (const [id, name] of options) s.add(new Option(name, id));
  s.value = initial;
  s.onchange = () => change(s.value);
  wrap.append(s);
  return wrap;
}
const status = (text) => ($("#status").textContent = text);
const clean = (s) =>
  String(s)
    .replace(/^MUS_Enter_Location_|^Play_|^MUS_/i, "")
    .replaceAll("_", " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2");
const clock = (s) =>
  Math.floor(Math.max(0, s) / 60) +
  ":" +
  String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0");
const get = async (name) => {
  const r = await fetch("/data/" + name);
  if (!r.ok)
    throw Error(
      "Catalog unavailable. Set SC_MUSIC_CATALOG or run npm run extract.",
    );
  return r.json();
};
const modes = ["Locations", "Events", "Parts"];
let mode = "Locations",
  cues,
  media,
  nodes,
  segments,
  player,
  selected,
  segment,
  variants = {},
  mutes = new Set(),
  solo = "",
  rows = [],
  limit = 100;
let branch = "all",
  nextId = "",
  choices = [],
  audition = null,
  activeRun = 0;

function stop() {
  activeRun++;
  player?.stop();
  if (audition) {
    audition.pause();
    audition = null;
  }
  status("Stopped");
}
function region(q) {
  const path = q.bindings?.map((b) => b.path).join(" ") || "";
  return (
    ["Nyx", "Pyro", "Stanton"].find(
      (x) =>
        path.toLowerCase().includes(x.toLowerCase()) ||
        q.name.toLowerCase().includes(x.toLowerCase()),
    ) || "Other locations"
  );
}
function isLocation(q) {
  return /location|levski|arccorp|orison|lorville|new_babbage|outpost|area18|barter_stall/i.test(
    q.name + " " + (q.bindings?.[0]?.path || ""),
  );
}
function directPart(id, path, duration) {
  return {
    id: "part:" + id,
    durationMs: duration * 1000,
    tracks: [
      {
        id,
        clips: [
          {
            sourceID: id,
            audio: path,
            trackID: "0",
            fPlayAt: 0,
            fBeginTrimOffset: 0,
            fEndTrimOffset: 0,
            fSrcDuration: duration * 1000,
          },
        ],
      },
    ],
  };
}
function descendants(id, result, seen = new Set()) {
  if (!id || seen.has(id)) return;
  seen.add(id);
  if (segments.has(id)) {
    result.add(id);
    return;
  }
  for (const j of nodes[id]?.children || []) descendants(j, result, seen);
}
function possible(q) {
  if (mode === "Parts") return [q.id];
  const result = new Set();
  for (const b of q.conditionalBranches || [])
    if (branch === "all" || branch === b.node) descendants(b.node, result);
  if (branch === "all") {
    for (const a of q.actions || [])
      if (a.type === "CAkActionPlay") descendants(a.idExt, result);
    for (const s of q.stingers || []) descendants(s.SegmentID, result);
    if (!result.size)
      for (const i of q.directMedia || [])
        if (media[i]) result.add("part:" + i);
  }
  return [...result];
}
function resolve(id) {
  if (segments.has(id)) return segments.get(id);
  const i = id.replace(/^part:/, "");
  return media[i]
    ? directPart(i, media[i].audio, media[i].durationSeconds)
    : null;
}
function title(id) {
  const s = resolve(id);
  return (
    (id.startsWith("part:") ? "Recording " + id.slice(5) : "Segment " + id) +
    (s
      ? " · " +
        clock(s.durationMs / 1000) +
        " · " +
        s.tracks.length +
        " layer" +
        (s.tracks.length === 1 ? "" : "s")
      : "")
  );
}
function browse(reset = false) {
  if (reset) limit = 100;
  const input = $("#search").value.trim().toLowerCase(),
    r = $("#region").value;
  let source = mode === "Parts" ? rows : cues;
  const found = source.filter(
    (q) =>
      (mode !== "Locations" || (isLocation(q) && (!r || region(q) === r))) &&
      (!input ||
        (
          clean(q.name) +
          " " +
          q.name +
          " " +
          q.id +
          " " +
          (q.bindings?.[0]?.path || "")
        )
          .toLowerCase()
          .includes(input)),
  );
  $("#count").textContent =
    found.length.toLocaleString() +
    " " +
    (mode === "Parts" ? "parts" : "events");
  $("#results").replaceChildren(
    ...found.slice(0, limit).map((q) => {
      const b = button(
        clean(q.name),
        () => choose(q),
        "result" + (selected === q ? " active" : ""),
      );
      b.title = q.name;
      return b;
    }),
  );
  if (limit < found.length)
    $("#results").append(
      button("Show more", () => {
        limit += 100;
        browse();
      }),
    );
  if (!found.length) $("#results").append(el("p", "No matching entries."));
}
function choose(q) {
  stop();
  selected = q;
  branch = "all";
  choices = possible(q);
  setSegment(choices[0]);
  browse();
  status("");
}
function setSegment(id) {
  segment = id ? resolve(id) : null;
  variants = {};
  mutes.clear();
  solo = "";
  nextId = "";
  render();
}
function setMode(m) {
  mode = m;
  $("#search").value = "";
  $("#region").hidden = m !== "Locations";
  $("#region").value = "";
  $("#tabs").replaceChildren(
    ...modes.map((x) => button(x, () => setMode(x), x === m ? "on" : "")),
  );
  const q =
    m === "Parts"
      ? rows.find((q) => q.id === "64910245") || rows[0]
      : m === "Locations"
        ? cues.find((q) => q.name === "MUS_Enter_Location_Nyx1") ||
          cues.find(isLocation)
        : cues.find((q) => q.directMedia?.length) || cues[0];
  if (q) choose(q);
  browse(true);
}
async function listen(path) {
  stop();
  const run = activeRun;
  audition = new Audio("/data/" + path);
  audition.onended = () => {
    if (run === activeRun) status("Playback finished");
  };
  await audition.play();
  if (run === activeRun) status("Auditioning individual recording");
}
function attachLayer(panel, t, index) {
  const row = el("div", "", "track");
  row.append(el("strong", "Layer " + (index + 1) + " · " + t.id));
  const mute = button(mutes.has(t.id) ? "Unmute" : "Mute", () => {
    mutes.has(t.id) ? mutes.delete(t.id) : mutes.add(t.id);
    player.mix(mutes, solo);
    render();
  });
  const single = button(solo === t.id ? "Unsolo" : "Solo", () => {
    solo = solo === t.id ? "" : t.id;
    player.mix(mutes, solo);
    render();
  });
  row.append(mute, single);
  panel.append(row);
  const subs = [...new Set(t.clips.map((c) => c.trackID))];
  if (subs.length > 1)
    panel.append(
      select(
        "Subtrack · " + (t.trackType?.label || "variant"),
        subs.map((k) => [k, k]),
        variants[t.id] ?? subs[0],
        (v) => {
          stop();
          variants[t.id] = v;
          render();
        },
      ),
    );
  const lane = el("div", "", "lane");
  panel.append(lane);
  for (const c of t.clips.filter(
    (c) => c.trackID === (variants[t.id] ?? subs[0]),
  )) {
    const tm = timing(c),
      bar = el("span", "", "clip");
    bar.style.left = (100000 * tm.at) / segment.durationMs + "%";
    bar.style.width = (100000 * tm.length) / segment.durationMs + "%";
    lane.append(bar);
    const info = media[c.sourceID];
    if (info?.loopingInfo)
      panel.append(
        button("Loop " + c.sourceID, async () => {
          stop();
          await player.loop(c.sourceID);
          status("Repeating authored loop � " + c.sourceID);
        }),
      );
    const path = c.audio || info?.audio;
    if (path)
      panel.append(
        button("▷ " + c.sourceID + " · " + tm.at.toFixed(2) + "s", () =>
          listen(path),
        ),
      );
  }
}
function neighboring() {
  const options = new Set(choices);
  if (!segments.has(segment.id)) return [];
  let id = segment.id;
  for (let i = 0; i < 6 && options.size < 2; i++) {
    id = nodes[id]?.parent?.[0];
    if (!id) break;
    descendants(id, options);
  }
  options.delete(segment.id);
  return [...options].filter((x) => segments.has(x));
}
async function play() {
  if (!segment) {
    if (selected.audio) await listen(selected.audio);
    return;
  }
  stop();
  const run = activeRun;
  status("Loading layers…");
  await player.play(segment, variants);
  if (run === activeRun) {
    player.mix(mutes, solo);
    status("Playing " + segment.id);
  }
}
function render() {
  const panel = $("#detail");
  panel.replaceChildren();
  if (!selected) return;
  const hero = el("div", "", "hero");
  hero.append(
    el(
      "div",
      mode === "Parts"
        ? "INDIVIDUAL PART"
        : region(selected).toUpperCase() + " / EVENT",
      "kicker",
    ),
    el("h2", clean(selected.name)),
    el("div", selected.name, "meta"),
  );
  const controls = el("div", "", "controls"),
    p = button(
      "▶ Play " + (mode === "Parts" ? "part" : "cue"),
      play,
      "primary",
    );
  p.disabled = !segment && !selected.audio;
  controls.append(p, button("■ Stop", stop), el("span", "", "time"));
  hero.append(controls, el("progress"));
  panel.append(hero);
  const bs = [
    ...new Map(
      (selected.conditionalBranches || []).map((b) => [b.node, b]),
    ).values(),
  ];
  if (bs.length)
    panel.append(
      select(
        "Conditional branch",
        [
          ["all", "Explore all candidate segments"],
          ...bs.map((b) => [
            b.node,
            b.node +
              " · " +
              b.conditions.map(([g, v]) => g + " = " + v).join(", "),
          ]),
        ],
        branch,
        (v) => {
          stop();
          branch = v;
          choices = possible(selected);
          setSegment(choices[0]);
        },
      ),
    );
  if (choices.length > 1)
    panel.append(
      select(
        "Cue rendition",
        choices.map((i) => [i, title(i)]),
        segment?.id,
        (i) => {
          stop();
          setSegment(i);
        },
      ),
    );
  if (segment) {
    panel.append(el("h3", "Layers & parts"));
    segment.tracks.forEach((t, i) => attachLayer(panel, t, i));
    const targets = neighboring();
    if (targets.length) {
      nextId = targets.includes(nextId) ? nextId : targets[0];
      panel.append(
        el("h3", "Transition"),
        select(
          "Destination segment",
          targets.map((i) => [i, title(i)]),
          nextId,
          (i) => {
            nextId = i;
            render();
          },
        ),
      );
      const rule = transition(segment.id, nextId, nodes);
      panel.append(
        el(
          "p",
          rule?.supported
            ? "Authored sync · " + rule.sync
            : rule
              ? "This rule needs runtime behavior. The destination can be auditioned separately."
              : "No matching transition rule. The destination can be auditioned separately.",
        ),
      );
      if (rule?.supported)
        panel.append(
          button("Queue transition", async () => {
            if (!player.current || player.current.id !== segment.id)
              throw Error("Play this segment before queuing a transition.");
            await player.change(
              resolve(nextId),
              {},
              rule,
              nodes[segment.id]?.AkMeterInfo,
            );
            if (player.pending) status("Transition queued · " + rule.sync);
          }),
        );
      panel.append(
        button("Open destination", () => {
          stop();
          if (!choices.includes(nextId)) choices.push(nextId);
          setSegment(nextId);
        }),
      );
    }
  } else if (!selected.audio)
    panel.append(el("p", "This control has no resolved playable segment."));
  if (selected.bindings) {
    const d = el("details");
    d.append(
      el("summary", "Event bindings & actions"),
      el(
        "pre",
        JSON.stringify(
          {
            bindings: selected.bindings,
            actions: selected.actions,
            stingers: selected.stingers,
          },
          null,
          2,
        ),
      ),
    );
    panel.append(d);
  }
}
async function init() {
  const manifest = await get("catalog.json");
  $("#build").textContent = "PTU / " + manifest.build;
  let data;
  [cues, media, nodes, data] = await Promise.all(
    [manifest.events, manifest.media, manifest.objects, manifest.segments].map(
      get,
    ),
  );
  segments = new Map(data.map((s) => [s.id, s]));
  player = new Player(media);
  rows = [
    ...data.map((s) => ({ id: s.id, name: "Segment " + s.id })),
    ...Object.keys(media).map((id) => ({
      id: "part:" + id,
      name: "Recording " + id,
    })),
  ];
  $("#region").add(new Option("All locations", ""));
  for (const r of ["Nyx", "Pyro", "Stanton", "Other locations"])
    $("#region").add(new Option(r, r));
  $("#region").onchange = () => browse(true);
  $("#search").oninput = () => browse(true);
  setMode("Locations");
  setInterval(() => {
    const before = player.current;
    player.tick();
    const v = player.current;
    if (v && before !== v && v.id !== segment?.id) {
      if (!choices.includes(v.id)) choices.push(v.id);
      setSegment(v.id);
      status("Playing " + v.id);
    }
    if (before && !v) status("Playback finished");
    const dt = v ? Math.max(0, player.ctx.currentTime - v.start + v.offset) : 0;
    const time = $(".time"),
      bar = $("progress");
    if (time)
      time.textContent =
        clock(dt) + " / " + clock((segment?.durationMs || 0) / 1000);
    if (bar) {
      bar.max = segment?.durationMs || 1;
      bar.value = dt * 1000;
    }
  }, 100);
}
init().catch((e) => status(e.message));
