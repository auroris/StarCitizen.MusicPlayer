import { openDownload } from "./downloads.js";
import { buildLibrary } from "./library.js";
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
  s.setAttribute("aria-label", label);
  for (const [id, name] of options) s.add(new Option(name, id));
  s.value = initial;
  s.onchange = () =>
    Promise.resolve(change(s.value)).catch((e) => status(e.message));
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
let cues,
  media,
  nodes,
  segments,
  player,
  selected,
  segment,
  variants = {},
  mutes = new Set(),
  solo = "",
  limit = 100,
  choices = [],
  audition = null,
  activeRun = 0,
  partsOpen = false,
  changing = false;
function stop() {
  activeRun++;
  player?.stop();
  if (audition) {
    audition.pause();
    audition = null;
  }
  changing = false;
  status("Stopped");
  if (selected) render();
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
function resolve(id) {
  if (segments.has(id)) return segments.get(id);
  const i = id.replace(/^part:/, "");
  return media[i]
    ? directPart(i, media[i].audio, media[i].durationSeconds)
    : null;
}
function browse(reset = false) {
  if (reset) limit = 100;
  const input = $("#search").value.trim().toLowerCase(),
    r = $("#region").value;
  const found = cues.filter(
    (q) =>
      (!r || q.locations.has(r)) &&
      (!input ||
        (q.name + " " + [...q.locations].join(" "))
          .toLowerCase()
          .includes(input)),
  );
  $("#count").textContent = found.length.toLocaleString() + " cues";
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
  partsOpen = false;
  changing = false;
  choices = q.choices;
  setSegment(choices[0]);
  browse();
  status("");
}
function setSegment(id) {
  segment = id ? resolve(id) : null;
  variants = {};
  mutes.clear();
  solo = "";
  for (const t of segment?.tracks || []) {
    const clip = t.clips.find((c) => c.audio || media[c.sourceID]);
    if (clip) variants[t.id] = clip.trackID;
  }
  render();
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
  const subs = [
    ...new Set(
      t.clips.filter((c) => c.audio || media[c.sourceID]).map((c) => c.trackID),
    ),
  ];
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
        button("Download part", () =>
          openDownload({
            name: selected.name + " - " + c.sourceID,
            path,
            channels: info?.channels,
          }),
        ),
        button("▷ " + c.sourceID + " · " + tm.at.toFixed(2) + "s", () =>
          listen(path),
        ),
      );
  }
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
    status("Playing");
  }
}
function render() {
  const panel = $("#detail");
  panel.replaceChildren();
  if (!selected) return;
  const hero = el("div", "", "hero");
  hero.append(
    el("div", [...selected.locations].join(" · "), "kicker"),
    el("h2", selected.name),
  );
  const controls = el("div", "", "controls");
  controls.append(
    button("▶ Play", play, "primary"),
    button("■ Stop", stop),
    button("Download", () => {
      const part =
        segment?.id.startsWith("part:") && !mutes.size
          ? media[segment.id.slice(5)]
          : null;
      openDownload({
        name:
          selected.name +
          (choices.length > 1
            ? " - Variation " + (choices.indexOf(segment.id) + 1)
            : ""),
        path: selected.audio || part?.audio,
        channels: part?.channels,
        segment,
        media,
        variants: { ...variants },
        mutes: new Set(mutes),
        solo,
      });
    }),
    el("span", "", "time"),
  );
  hero.append(controls, el("progress"));
  panel.append(hero);
  if (choices.length > 1) {
    const selector = select(
      "Variation",
      choices.map((id, i) => [
        id,
        "Variation " + (i + 1) + " · " + clock(resolve(id).durationMs / 1000),
      ]),
      segment.id,
      changeVariation,
    );
    const shuffle = button("Shuffle variations", () =>
      changeVariation(
        choices[
          (choices.indexOf(segment.id) +
            1 +
            Math.floor(Math.random() * (choices.length - 1))) %
            choices.length
        ],
      ),
    );
    selector.querySelector("select").disabled = shuffle.disabled =
      changing || !!player.pending;
    panel.append(selector, shuffle);
  }
  if (segment) {
    segment.tracks.forEach((track, index) => {
      const subs = [
        ...new Set(
          track.clips
            .filter((c) => c.audio || media[c.sourceID])
            .map((c) => c.trackID),
        ),
      ];
      if (subs.length < 2) return;
      panel.append(
        select(
          segment.tracks.length > 1
            ? "Layer " + (index + 1) + " variation"
            : "Take",
          subs.map((id, i) => [id, "Take " + (i + 1)]),
          variants[track.id] ?? subs[0],
          async (id) => {
            const playing = !!player.current;
            variants[track.id] = id;
            if (playing) await play();
            render();
          },
        ),
      );
    });
    const details = el("details");
    details.open = partsOpen;
    details.ontoggle = () => {
      if (details.isConnected) partsOpen = details.open;
    };
    details.append(el("summary", "Parts"));
    segment.tracks.forEach((t, i) => attachLayer(details, t, i));
    panel.append(details);
  }
}
async function changeVariation(id) {
  if (changing || player.pending || segment.id === id) return;
  const run = activeRun;
  if (player.current) {
    const rule = transition(segment.id, id, nodes);
    if (rule?.supported) {
      changing = true;
      render();
      try {
        const target = resolve(id),
          defaults = {};
        for (const t of target.tracks) {
          const c = t.clips.find((c) => c.audio || media[c.sourceID]);
          if (c) defaults[t.id] = c.trackID;
        }
        await player.change(
          target,
          defaults,
          rule,
          nodes[segment.id]?.AkMeterInfo,
        );
        if (run !== activeRun) return;
        if (player.pending) {
          status("Variation queued · " + rule.sync);
          return;
        }
      } catch (e) {
        if (run !== activeRun) return;
        if (!e.message.includes("window has passed")) {
          status(e.message);
          return;
        }
      } finally {
        if (run === activeRun) {
          changing = false;
          render();
        }
      }
    }
    setSegment(id);
    await play();
    return;
  }
  stop();
  setSegment(id);
  status("");
}
async function init() {
  let data,
    build,
    channel = "PTU";
  if (window.desktopMusic) {
    const { desktopCatalog } = await import("./desktop-catalog.js");
    ({
      events: cues,
      media,
      objects: nodes,
      segments: data,
      channel,
      build,
    } = await desktopCatalog(status));
  } else {
    const manifest = await get("catalog.json");
    build = manifest.build;
    channel = manifest.channel ?? channel;
    [cues, media, nodes, data] = await Promise.all(
      [
        manifest.events,
        manifest.media,
        manifest.objects,
        manifest.segments,
      ].map(get),
    );
  }
  $("#build").textContent = channel + " / " + build;
  segments = new Map(data.map((s) => [s.id, s]));
  player = new Player(media);
  cues = buildLibrary(cues, segments, nodes, media);
  $("#region").add(new Option("All locations", ""));
  for (const r of [...new Set(cues.flatMap((q) => [...q.locations]))].sort())
    $("#region").add(new Option(r, r));
  $("#region").onchange = () => browse(true);
  $("#search").oninput = () => browse(true);
  if (cues.length)
    choose(cues.find((q) => q.name.includes("Moonlight Sonata")) || cues[0]);
  setInterval(() => {
    const before = player.current;
    player.tick();
    const v = player.current;
    if (v && before !== v && v.id !== segment?.id) {
      if (!choices.includes(v.id)) choices.push(v.id);
      setSegment(v.id);
      status("Playing");
    }
    if (before && !v) status("Playback finished");
    const dt = audition
      ? audition.currentTime
      : v
        ? Math.max(0, player.ctx.currentTime - v.start + v.offset)
        : 0;
    const time = $(".time"),
      bar = $("#detail progress");
    if (time)
      time.textContent =
        clock(dt) +
        " / " +
        clock((segment?.durationMs || (audition?.duration || 0) * 1000) / 1000);
    if (bar) {
      bar.max = segment?.durationMs || (audition?.duration || 0) * 1000 || 1;
      bar.value = dt * 1000;
    }
  }, 100);
}
init().catch((e) => status(e.message));
