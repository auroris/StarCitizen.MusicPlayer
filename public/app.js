import { savedMixes, storeMix } from "./variations.js";
import { openDownload } from "./downloads.js";
import { buildLibrary } from "./library.js";
import { Player, authoredDb, peak, timing, transition } from "./engine.js";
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
  position = 0,
  custom = false,
  solos = new Set(),
  records = [],
  loadedName = "",
  draft,
  busy = false,
  limit = 100,
  choices = [],
  audition = null,
  activeRun = 0,
  partsOpen = false,
  changing = false;
const drafts = new Map();
function stop() {
  position = 0;
  busy = false;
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
  if (!segment && q.audio) {
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      if (selected !== q) return;
      const id = "file:" + q.audio;
      segments.set(id, directPart(id, q.audio, audio.duration));
      segments.get(id).id = id;
      choices = [id];
      setSegment(id);
    };
    audio.src = "/data/" + q.audio;
  }
  browse();
  status("");
}
function setSegment(id) {
  segment = id ? resolve(id) : null;
  position = 0;
  solos.clear();
  loadedName = "";
  const key = JSON.stringify([selected.id, id]);
  draft = drafts.get(key) ?? {
    levels: {},
    takes: {},
    mutes: [],
    master: 0,
    custom: false,
  };
  drafts.set(key, draft);
  custom = draft.custom;
  variants = takes();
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
          status("Repeating authored loop · " + c.sourceID);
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
function takes(base = segment, settings = draft, customTakes = custom) {
  const result = {};
  for (const track of base?.tracks || []) {
    const ids = track.clips
      .filter((c) => c.audio || media[c.sourceID])
      .map((c) => c.trackID);
    const choice = customTakes ? settings?.takes[track.id] : null;
    result[track.id] = ids.includes(choice) ? choice : ids[0];
  }
  return result;
}
function currentMix() {
  return custom
    ? {
        levels: draft.levels,
        mutes: draft.mutes,
        master: draft.master,
        solos: [...solos],
      }
    : {};
}
function elapsed() {
  const v = player.current;
  return v
    ? Math.max(0, player.ctx.currentTime - v.start + v.offset)
    : position;
}
async function play(at = position) {
  if (!segment) {
    if (selected.audio) await listen(selected.audio);
    return;
  }
  const duration = segment.durationMs / 1000;
  at = at >= duration ? 0 : at;
  stop();
  position = at;
  busy = true;
  const run = activeRun;
  status("Loading layers…");
  render();
  try {
    await player.play(segment, variants, at);
    if (run === activeRun) {
      player.mix(currentMix());
      status("Playing");
    }
  } finally {
    if (run === activeRun) {
      busy = false;
      render();
    }
  }
}
function pause() {
  const at = elapsed();
  stop();
  position = at;
  render();
  status("Paused");
}
function applyMix(mode = true) {
  custom = draft.custom = mode;
  const next = takes(),
    changed = JSON.stringify(next) !== JSON.stringify(variants);
  variants = next;
  if (changed && (player.current || busy)) {
    play(elapsed()).catch((e) => status(e.message));
    return;
  }
  player.mix(currentMix());
}
function strip(label, id) {
  const master = id === null;
  const base = master ? 0 : authoredDb(id, nodes);
  const level = custom
    ? master
      ? draft.master
      : (draft.levels[id] ?? base)
    : base;
  const card = el("div", "", "strip" + (master ? " master" : ""));
  const value = el("output", level + " dB"),
    slider = el("input");
  slider.type = "range";
  slider.min = Math.min(-96, base);
  slider.max = Math.max(12, base);
  slider.step = 0.5;
  slider.value = level;
  slider.setAttribute("aria-label", label + " gain");
  const meters = el("div", "", "meters");
  for (const k of master ? ["left", "right"] : [id]) {
    const meter = el("meter");
    meter.min = 0;
    meter.max = 1;
    meter.dataset.signal = k;
    meter.setAttribute("aria-label", label + " level " + k);
    meters.append(meter);
  }
  const setLevel = () => {
    const v = Number(slider.value);
    if (master) draft.master = v;
    else draft.levels[id] = v;
    applyMix();
    value.textContent = v + " dB";
    syncMode();
  };
  slider.oninput = setLevel;
  slider.onchange = () => render();
  slider.ondblclick = () => {
    slider.value = base;
    setLevel();
  };
  card.append(el("strong", label), meters, slider, value);
  if (master) {
    const clip = el("span", "Clip", "clip-light");
    clip.id = "clip-light";
    card.append(clip);
  } else {
    const buttons = el("div", "", "strip-buttons");
    for (const [text, active, action] of [
      [
        "Mute",
        draft.mutes.includes(id),
        () => {
          draft.mutes = draft.mutes.includes(id)
            ? draft.mutes.filter((x) => x !== id)
            : [...draft.mutes, id];
        },
      ],
      [
        "Solo",
        solos.has(id),
        () => {
          solos.has(id) ? solos.delete(id) : solos.add(id);
        },
      ],
    ]) {
      const b = button(
        text,
        () => {
          action();
          applyMix();
          render();
        },
        custom && active ? "on" : "",
      );
      b.setAttribute("aria-label", label + " " + text);
      b.setAttribute("aria-pressed", custom && active);
      buttons.append(b);
    }
    card.append(buttons);
  }
  return card;
}
function syncMode() {
  for (const b of document.querySelectorAll("[data-mode]")) {
    const on = (b.dataset.mode === "custom") === custom;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
  }
}
async function saveMix() {
  const dialog = $("#save-mix"),
    input = dialog.querySelector("input");
  input.value = loadedName;
  input.setCustomValidity("");
  const target = selected,
    base = segment;
  dialog.showModal();
  input.focus();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    if (selected !== target || segment !== base) {
      dialog.close();
      return;
    }
    const existing = records.find(
      (r) => r.cue === target.id && r.name === name,
    );
    if (existing && existing.name !== loadedName) {
      input.setCustomValidity(
        "Choose another name or open the existing variation to update it.",
      );
      input.reportValidity();
      input.oninput = () => input.setCustomValidity("");
      return;
    }
    const record = {
      tracks: base.tracks.map((t) => t.id),
      id: existing?.id ?? crypto.randomUUID(),
      cue: target.id,
      cueName: target.name,
      base: base.id,
      name,
      mix: structuredClone(
        custom ? draft : { levels: {}, takes: {}, mutes: [], master: 0 },
      ),
    };
    try {
      await storeMix(record);
      records = await savedMixes();
      loadedName = name;
      dialog.close();
      render();
      status("Saved " + name);
    } catch (err) {
      status(err.message);
      dialog.close();
    }
  };
}
function loadRecord(r) {
  const target = cues.find((q) => q.id === r.cue);
  if (target && target !== selected) choose(target);
  if (!segment || !choices.includes(r.base)) {
    status(
      "Base segment " +
        r.base +
        " is unavailable. Select a replacement and use Repair saved variation.",
    );
    repair = r;
    render();
    return;
  }
  const wasPlaying = !!player.current,
    at = segment.id === r.base ? elapsed() : 0;
  stop();
  setSegment(r.base);
  Object.assign(draft, structuredClone(r.mix));
  draft.sourceTracks = [...(r.tracks || [])];
  custom = draft.custom = true;
  loadedName = r.name;
  solos.clear();
  variants = takes();
  position = at;
  render();
  if (wasPlaying) play(at).catch((e) => status(e.message));
}
let repair = null;
async function rebase(r) {
  const record = {
    ...r,
    cue: selected.id,
    cueName: selected.name,
    base: segment.id,
  };
  await storeMix(record);
  records = await savedMixes();
  repair = null;
  loadRecord(record);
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
  const running = !!player.current || busy;
  controls.append(
    button(
      running ? "Pause" : "▶ Play",
      () => (running ? pause() : play()),
      "primary",
    ),
    button("Stop", stop),
    button("Download", () => {
      const part = segment?.id.startsWith("part:")
        ? media[segment.id.slice(5)]
        : null;
      openDownload({
        name:
          loadedName ||
          selected.name +
            (choices.length > 1
              ? " - Variation " + (choices.indexOf(segment?.id) + 1)
              : ""),
        path: custom ? null : selected.audio || part?.audio,
        channels: part?.channels,
        segment,
        media,
        nodes,
        variants: { ...variants },
        mix: structuredClone(currentMix()),
        prepared:
          player.last?.key === JSON.stringify([segment?.id, variants])
            ? player.last.prepared
            : null,
      });
    }),
    el("span", "", "time"),
  );
  hero.append(controls);
  if (segment) {
    const seek = el("input");
    seek.id = "seek";
    seek.type = "range";
    seek.min = 0;
    seek.max = segment.durationMs / 1000;
    seek.step = 0.01;
    seek.value = elapsed();
    seek.setAttribute("aria-label", "Seek");
    seek.oninput = () => {
      seek.dataset.drag = "yes";
      $(".time").textContent = clock(+seek.value) + " / " + clock(+seek.max);
    };
    seek.onchange = () => {
      delete seek.dataset.drag;
      position = +seek.value;
      if (player.current || busy)
        play(position).catch((e) => status(e.message));
    };
    hero.append(seek);
  }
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
    const toolbar = el("div", "", "controls");
    for (const [label, mode] of [
      ["Original", false],
      ["My mix", true],
    ]) {
      const b = button(label, () => {
        applyMix(mode);
        render();
      });
      b.dataset.mode = mode ? "custom" : "original";
      toolbar.append(b);
    }
    toolbar.append(button("Save as variation", saveMix));
    panel.append(toolbar);
    syncMode();
    const saved = records.filter(
      (r) => r.cue === selected.id || !cues.some((q) => q.id === r.cue),
    );
    if (saved.length)
      panel.append(
        select(
          "My variations",
          [
            ["", "Choose a saved mix"],
            ...saved.map((r) => [
              r.id,
              r.name + (r.cue !== selected.id ? " (missing cue)" : ""),
            ]),
          ],
          saved.find((r) => r.name === loadedName)?.id || "",
          (id) => {
            const r = saved.find((v) => v.id === id);
            if (r) loadRecord(r);
          },
        ),
      );
    if (repair)
      panel.append(
        button("Repair saved variation using this segment", () =>
          rebase(repair),
        ),
      );
    const desk = el("div", "", "mix-desk");
    segment.tracks.forEach((t, i) =>
      desk.append(strip("Layer " + (i + 1), t.id)),
    );
    desk.append(strip("Master", null));
    panel.append(desk);
    const ids = new Set(segment.tracks.map((t) => t.id));
    const missing = [
      ...new Set([
        ...(draft.sourceTracks || []),
        ...Object.keys(draft.levels),
        ...Object.keys(draft.takes),
        ...draft.mutes,
      ]),
    ].filter((id) => !ids.has(id));
    for (const id of missing)
      panel.append(
        select(
          "Missing layer " + id,
          [
            ["", "Assign edits to a layer"],
            ...segment.tracks.map((t, i) => [t.id, "Layer " + (i + 1)]),
          ],
          "",
          (dest) => {
            if (!dest) return;
            for (const field of ["levels", "takes"])
              if (id in draft[field]) {
                draft[field][dest] = draft[field][id];
                delete draft[field][id];
              }
            draft.sourceTracks = (draft.sourceTracks || []).filter(
              (k) => k !== id,
            );
            draft.mutes = draft.mutes.map((k) => (k === id ? dest : k));
            applyMix();
            render();
            status("Save the variation to keep this repair.");
          },
        ),
      );
    segment.tracks.forEach((track, index) => {
      const subs = [
        ...new Set(
          track.clips
            .filter((c) => c.audio || media[c.sourceID])
            .map((c) => c.trackID),
        ),
      ];
      if (track.id in draft.takes && !subs.includes(draft.takes[track.id])) {
        panel.append(
          button("Repair missing take on layer " + (index + 1), () => {
            delete draft.takes[track.id];
            applyMix();
            render();
            status("Save the variation to keep this repair.");
          }),
        );
      }
      if (subs.length < 2) return;
      panel.append(
        select(
          segment.tracks.length > 1
            ? "Layer " + (index + 1) + " variation"
            : "Take",
          subs.map((id, i) => [id, "Take " + (i + 1)]),
          variants[track.id] ?? subs[0],
          async (id) => {
            draft.takes[track.id] = id;
            applyMix();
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
          destDraft = drafts.get(JSON.stringify([selected.id, id]));
        const defaults = takes(target, destDraft, destDraft?.custom);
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
  player = new Player(media, nodes);
  records = await savedMixes();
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
      player.mix(currentMix());
      status("Playing");
    }
    if (before && !v) {
      position = 0;
      render();
      status("Playback finished");
    }
    const dt = audition ? audition.currentTime : elapsed(),
      seek = $("#seek"),
      time = $(".time");
    if (!seek?.dataset.drag) {
      if (seek) seek.value = dt;
      if (time)
        time.textContent =
          clock(dt) + " / " + clock((segment?.durationMs || 0) / 1000);
    }
    let clipped = false;
    for (const meter of document.querySelectorAll("[data-signal]")) {
      const key = meter.dataset.signal,
        main = ["left", "right"].indexOf(key);
      const level = peak(
        main >= 0 ? player.stereo?.[main] : v?.meters?.get(key),
      );
      meter.value = level;
      if (main >= 0 && level >= 1) clipped = true;
    }
    $("#clip-light")?.classList.toggle("over", clipped);
  }, 100);
}
init().catch((e) => status(e.message));
