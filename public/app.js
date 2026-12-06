import {
  renderLayerChoices,
  renderVariationSelector,
  openSaveVariation,
} from "./variation-view.js";
import { TransportPosition } from "./transport.js";
import { mixerStrip } from "./mixer-view.js";
import { transportView } from "./transport-view.js";
import { renderLibrary } from "./library-view.js";
import { attachLayer } from "./parts-view.js";
import {
  selectedTakes,
  mixSettings,
  setLevel,
  toggleMute,
  toggleSolo,
  setTake,
  reassignLayer,
} from "./mix-state.js";
import { savedMixes, storeMix } from "./variations.js";
import { openDownload } from "./downloads.js";
import { buildLibrary } from "./library.js";
import { Player, authoredDb, peak, transition } from "./engine.js";
import { $, el, button, select, status, clock } from "./ui.js";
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
const cursor = new TransportPosition();
const drafts = new Map();
function stop() {
  cursor.position = 0;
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
  renderLibrary(cues, selected, limit, choose, () => {
    limit += 100;
    browse();
  });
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
  cursor.position = 0;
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
function takes(
  base = segment,
  settings = draft,
  customTakes = settings?.custom,
) {
  return selectedTakes(base, media, settings, customTakes);
}
function currentMix() {
  return mixSettings(draft, draft.custom, solos);
}
function elapsed() {
  return cursor.elapsed(player.current, player.ctx?.currentTime);
}
async function play(at = cursor.position) {
  if (!segment) {
    if (selected.audio) await listen(selected.audio);
    return;
  }
  const duration = segment.durationMs / 1000;
  at = at >= duration ? 0 : at;
  stop();
  cursor.position = at;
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
  cursor.position = at;
  render();
  status("Paused");
}
function applyMix(mode = true) {
  draft.custom = mode;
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
  const level = draft.custom
    ? master
      ? draft.master
      : (draft.levels[id] ?? base)
    : base;
  return mixerStrip(label, id, {
    base,
    level,
    custom: draft.custom,
    muted: draft.mutes.includes(id),
    solo: solos.has(id),
    onLevel: (v) => {
      setLevel(draft, id, v);
      applyMix();
      syncMode();
    },
    onMute: () => {
      toggleMute(draft, id);
      applyMix();
    },
    onSolo: () => {
      toggleSolo(solos, id);
      applyMix();
    },
    refresh: render,
  });
}
function syncMode() {
  for (const b of document.querySelectorAll("[data-mode]")) {
    const on = (b.dataset.mode === "custom") === draft.custom;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
  }
}
function saveMix() {
  const target = selected,
    base = segment;
  openSaveVariation({
    initialName: loadedName,
    isCurrent: () => target === selected && base === segment,
    lookup: (name) =>
      records.find((r) => r.cue === target.id && r.name === name),
    async save(name, existing) {
      const record = {
        tracks: base.tracks.map((t) => t.id),
        id: existing?.id ?? crypto.randomUUID(),
        cue: target.id,
        cueName: target.name,
        base: base.id,
        name,
        mix: structuredClone(
          draft.custom
            ? draft
            : { levels: {}, takes: {}, mutes: [], master: 0 },
        ),
      };
      await storeMix(record);
      records = await savedMixes();
      loadedName = name;
      render();
      status("Saved " + name);
    },
  });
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
  draft.custom = true;
  loadedName = r.name;
  solos.clear();
  variants = takes();
  cursor.position = at;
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
function downloadSelection() {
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
    path: draft.custom ? null : selected.audio || part?.audio,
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
}
function seekTo(seconds) {
  cursor
    .seek(seconds, player.current || busy, play)
    ?.catch((e) => status(e.message));
}
function render() {
  const panel = $("#detail");
  panel.replaceChildren();
  if (!selected) return;
  panel.append(
    transportView(selected, segment, {
      position: elapsed(),
      running: !!player.current || busy,
      onToggle: () => (player.current || busy ? pause() : play()),
      onStop: stop,
      onSeek: seekTo,
      onDownload: downloadSelection,
    }),
  );
  renderVariationSelector(
    panel,
    choices,
    segment,
    resolve,
    changeVariation,
    changing || !!player.pending,
  );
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
    renderLayerChoices(panel, {
      segment,
      draft,
      media,
      variants,
      onReassign(id, dest) {
        reassignLayer(draft, id, dest);
        applyMix();
        render();
        status("Save the variation to keep this repair.");
      },
      onTake(track, id) {
        setTake(draft, track, id);
        applyMix();
        render();
        if (id === undefined) status("Save the variation to keep this repair.");
      },
    });
    const details = el("details");
    details.open = partsOpen;
    details.ontoggle = () => {
      if (details.isConnected) partsOpen = details.open;
    };
    details.append(el("summary", "Parts"));
    segment.tracks.forEach((t, i) =>
      attachLayer(details, t, i, {
        media,
        variants,
        segment,
        name: selected.name,
        listen,
        loop: async (id) => {
          stop();
          await player.loop(id);
          status("Repeating authored loop · " + id);
        },
      }),
    );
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
      cursor.position = 0;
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
