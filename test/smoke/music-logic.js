// Music Logic, end to end in the real app: what docs/music-logic.md says a
// listener can do, driven through the UI and checked against both the page
// and session.snapshot(), with main-thread timings of the session's work.
// Nothing here names a piece: options are picked by their properties, so
// any indexed game version will do.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { probe } from "./probe.js";

const FRAME = 16,
  LONG = 50;
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

export async function musicLogic({ page, report, shots, Skip, wait }) {
  const ok = report.check.bind(report),
    say = report.note.bind(report);
  const timings = [];
  const look = (fn, ...args) => page.eval(fn, ...args);
  const snap = () => look(() => __smoke.snap());
  const cur = () => look(() => __smoke.cur());
  const shot = async (name) => shots && (await page.screenshot(path.join(shots, name)), say("screenshot " + name));

  // Times one action: the page's event handlers and the session's spans.
  async function measure(label, action, { settle = 250, later = false } = {}) {
    await look((l) => __smoke.arm(l), label);
    await action();
    await wait(settle);
    const a = await look(() => __smoke.take());
    // `later`: the work runs after the event (an await), so every span counts.
    const spans = a.events.length && !later ? a.spans.filter((x) => x.event) : a.spans;
    const ms = a.events.length ? a.events.reduce((t, e) => t + e.ms, 0) : spans.filter((x) => x.depth === 0).reduce((t, x) => t + x.ms, 0);
    timings.push({ label, ms, options: a.options, entries: a.entries, spans });
    return a;
  }
  const record = (label, ms, extra = {}) => timings.push({ label, ms, options: extra.options ?? "", entries: extra.entries ?? "", spans: extra.spans ?? [] });
  // The last timing narrowed to one span and what ran inside it (spans are
  // listed as they end, so its children come straight before it).
  function only(name, label) {
    const t = timings.at(-1),
      k = t.spans.findIndex((x) => x.name === name);
    if (k < 0) return;
    let j = k;
    while (j > 0 && t.spans[j - 1].depth > t.spans[k].depth) j--;
    Object.assign(t, { label, ms: t.spans[k].ms, spans: t.spans.slice(j, k + 1) });
  }
  // Pointing fires no event this can time; the cost is the refresh it asks
  // for (point, tick, snapshot), and the refreshes while it stays (max).
  function pointing(a) {
    const t = timings.at(-1),
      i = a.spans.findIndex((x) => x.name === "point" && x.depth === 0);
    if (i < 0) return;
    let j = i + 1,
      ms = a.spans[i].ms;
    for (; j < a.spans.length; j++)
      if (a.spans[j].depth === 0) {
        ms += a.spans[j].ms;
        if (a.spans[j].name === "snapshot") break;
      }
    const later = a.spans.slice(j + 1).filter((x) => x.depth === 0 && x.name === "snapshot").map((x) => x.ms);
    Object.assign(t, { ms, spans: a.spans.slice(i, j + 1), max: later.length ? Math.max(...later) : undefined });
  }

  // ── Loading ────────────────────────────────────────────────────────────
  const loaded = await page.until(() => {
    const none = [...document.querySelectorAll("h2")].find(h => h.textContent === "No music library loaded")?.parentElement;
    if (none) return { empty: [...none.querySelectorAll("h2, p")].map((n) => n.textContent).join(". ") };
    const build = document.querySelector("header [title='Manage versions'][role=button]")?.textContent ?? "";
    if (/Index only/.test(build)) return { indexOnly: build };
    const live = document.querySelector("[aria-label=View] input[value=live]");
    if (live && !live.disabled && window.scMusic?.session) return { build };
    return null;
  }, { timeout: 240000, every: 500, what: "the catalog to load" });
  if (loaded.empty) throw new Skip("No game version is loaded: " + loaded.empty.trim());
  if (loaded.indexOnly) throw new Skip("The game version loaded has no audio (" + loaded.indexOnly + ")");
  console.log("Loaded " + loaded.build);
  await look(probe);

  // ── Set up and begin ───────────────────────────────────────────────────
  await report.step("Set up and begin", async () => {
    await page.click(() => document.querySelector("[aria-label=View] input[value=live]"));
    // The profile copy may carry a session kept from the user's last visit.
    const kept = await snap();
    if (kept.phase !== "setup") {
      ok("A session kept from before is restored paused, with its log", kept.phase === "paused" && kept.entries.length > 0, kept.entries.length + " entries");
      await page.click(() => __smoke.button("Reset"));
      await page.until(() => __smoke.s.phase === "setup", { what: "reset of the restored session" });
    }
    const s0 = await snap();
    ok("Music Logic opens in set-up", s0.phase === "setup" && (await look(() => !!__smoke.button("Begin"))));
    // The docs' example: TSG in Nyx, where the catalog has it.
    const tsg = [
      ["Master", /^PU$/], ["System Or Shared", /^Star Systems$/], ["Star System", /^Nyx System$/],
      ["Ingame Mission", /^Mission Active$/], ["Nyx Missions", /^TSG$/], ["Nyx TSG Progress", /^TSG 5 Infiltrate$/],
      ["Nyx TSG Locations", /^Internal$/], ["Combat Intensity", /^Ambient$/], ["Global State", /^FPS$/],
    ];
    const set = [];
    for (const [name, re] of tsg) {
      const o = (await look((n) => __smoke.optionsOf(n), name)).find((x) => re.test(x.name));
      if (!o) continue;
      await look((n, v) => __smoke.select(n, v), name, o.value);
      set.push(name + " = " + o.name);
      await wait(100);
    }
    say(set.length === tsg.length ? "set up the docs' TSG example" : "set up " + set.length + " of the TSG example's inputs");
    const unused = await look(() => __smoke.unused()?.textContent ?? null);
    if (unused) {
      await page.click(() => __smoke.unused());
      const shown = await look(() => ({ open: __smoke.unused()?.getAttribute("aria-expanded") === "true", text: __smoke.unused()?.textContent, idle: [...document.querySelectorAll("[data-idle]")].filter((n) => n.offsetParent).length }));
      ok("Show unused lists the unused inputs", shown.open && shown.text === "Hide unused" && shown.idle > 0, unused + ", " + shown.idle + " shown");
      await page.click(() => __smoke.unused());
    } else say("no unused inputs in set-up");
    await shot("music-logic-setup.png");
    await measure("begin() from Game Inputs", async () => {
      await page.click(() => __smoke.button("Begin"));
      await page.until(() => __smoke.s.phase === "playing" && __smoke.s.entries.length > 0, { timeout: 30000, what: "Music Logic to begin" });
    }, { settle: 100, later: true });
    only("open", "begin(): open(), once the audio is running");
    await page.until(() => window.scMusic.host.sounding.size > 0, { timeout: 30000, what: "audio to start" });
    await wait(1500);
    const state = await look(() => ({
      phase: __smoke.s.phase,
      ctx: __smoke.ctx(),
      sounding: window.scMusic.host.sounding.size,
      log: __smoke.s.log.map((l) => l.text),
      current: __smoke.cur(),
      title: __smoke.transport().querySelector("h2").textContent,
      rows: document.querySelectorAll("[data-entry]").length,
    }));
    ok("A piece is sounding on a running AudioContext", state.phase === "playing" && state.ctx === "running" && state.sounding > 0, state.sounding + " voices, context " + state.ctx);
    ok("The log has an entry, shown as the current row", !!state.current && state.rows >= 1 && state.title === state.current.name, state.current?.name);
    ok("The session log notes the start", state.log.some((t) => /^Started/.test(t)), state.log[0]);
    const p0 = state.current.position;
    await wait(1000);
    const p1 = (await cur()).position;
    ok("Playback advances", p1 > p0 + 0.5, p0.toFixed(2) + " → " + p1.toFixed(2) + " s");
  });

  // The app's own refresh while playing, sampled as it runs.
  await report.step("Refresh while playing", async () => {
    await look(() => ((__smoke.refresh = []), (__smoke.sampling = true)));
    await wait(3000);
    const samples = await look(() => ((__smoke.sampling = false), __smoke.refresh));
    ok("The view refreshes while playing", samples.length >= 10, samples.length + " refreshes in 3 s");
    for (const key of ["tick", "snapshot", "update"]) {
      const xs = samples.map((x) => x[key]).filter((x) => x != null);
      timings.push({
        label: { tick: "session.tick() while playing", snapshot: "session.snapshot() while playing", update: "view.update() while playing" }[key],
        ms: median(xs),
        max: Math.max(...xs),
        options: samples.at(-1)?.options,
        entries: samples.at(-1)?.entries,
        spans: [],
      });
    }
  });

  // ── Transport ──────────────────────────────────────────────────────────
  await report.step("Transport", async () => {
    await page.click(() => __smoke.playPause());
    await page.until(() => __smoke.s.phase === "paused" && __smoke.ctx() === "suspended", { what: "pause" });
    const a = (await cur()).position;
    await wait(800);
    const b = (await cur()).position;
    ok("Pause holds the position and suspends the audio", a === b && (await look(() => __smoke.ctx())) === "suspended", a.toFixed(2) + " s");
    await page.click(() => __smoke.playPause());
    await page.until(() => __smoke.s.phase === "playing" && __smoke.ctx() === "running", { what: "resume" });
    await wait(1200);
    ok("Resume plays on", (await cur()).position > b + 0.3);

    const e = await cur();
    const to = Math.min(e.duration * 0.4, Math.max(e.entry, 5) + 20);
    await measure("seek within a piece", () => page.drag(() => __smoke.row().querySelector("[type=range][aria-label^=Seek]"), to / e.duration, to / e.duration, 1));
    await wait(600);
    const after = await cur();
    ok("Seeking a piece's bar moves playback there", near(after.position, to, 1.5), "asked " + to.toFixed(1) + ", at " + after.position.toFixed(1) + " s");
    // A seek drops what was sounding; the audio there may still be loading.
    const on = await page.until(() => __smoke.s.phase === "playing" && window.scMusic.host.sounding.size > 0, { timeout: 10000, what: "audio after the seek" }).catch(() => false);
    ok("…and it plays on", on);

    const whole = (await snap()).timeline;
    const f = 0.15;
    await measure("seek on the whole-log bar", () => page.drag(() => __smoke.transport().querySelector("[aria-label=Seek]"), f, f, 1));
    await wait(600);
    const t = (await snap()).timeline;
    ok("Seeking the whole-log bar moves playback there", near(t.position, f * whole.duration, 1.5), "asked " + (f * whole.duration).toFixed(1) + ", at " + t.position.toFixed(1) + " s of " + t.duration.toFixed(1));

    await page.click(() => document.querySelector("[aria-label='Session transport'] button[aria-label=Stop]"));
    await wait(300);
    const stopped = await look(() => ({ phase: __smoke.s.phase, sounding: window.scMusic.host.sounding.size, at: __smoke.cur()?.position, disabled: document.querySelector("[aria-label='Session transport'] button[aria-label=Stop]").disabled }));
    ok("Stop silences and returns to the piece's start", stopped.phase === "stopped" && stopped.sounding === 0 && stopped.at === 0 && stopped.disabled, JSON.stringify(stopped));
    await page.click(() => __smoke.playPause());
    await page.until(() => __smoke.s.phase === "playing" && window.scMusic.host.sounding.size > 0, { timeout: 15000, what: "play after stop" });
    ok("Play after Stop starts again", true);
  });

  // ── The row: Continue and Finish ───────────────────────────────────────
  await report.step("Continue and Finish", async () => {
    const quick = () => look(() => [...__smoke.row().querySelectorAll("[aria-label=Next] button[aria-pressed]")].map((b) => ({ text: b.textContent, pressed: b.getAttribute("aria-pressed") })));
    const q = await quick();
    ok("The row offers Continue, preselected", /^1?Continue/.test(q[0]?.text ?? "") && q[0].pressed === "true", q.map((x) => x.text).join(", "));
    const e = await cur();
    const finish = e.options.some((o) => o.id === "finish");
    ok("Finish is offered exactly when the piece has an outro of a second or more", finish === (q.some((x) => /Finish/.test(x.text))) && finish === e.duration - e.exit >= 1);
    if (finish) {
      await measure("pick Finish", () => page.click(() => [...__smoke.row().querySelectorAll("[aria-label=Next] button[aria-pressed]")].find((b) => /Finish/.test(b.textContent))));
      const f = await cur();
      ok("Picking Finish selects it", f.selected === "finish" && (await quick()).find((x) => /Finish/.test(x.text)).pressed === "true");
      await page.click(() => [...__smoke.row().querySelectorAll("[aria-label=Next] button[aria-pressed]")].find((b) => /Continue/.test(b.textContent)));
      ok("Picking Continue again cancels it", (await cur()).selected === "continue");
    } else say("this piece has no outro: Finish not offered");
    const preview = await look(() => ({ shown: document.querySelector("[title='Predicted next track']")?.textContent ?? null, next: __smoke.snap().nextTrackName }));
    ok("The predicted next track banner matches the session", preview.shown === preview.next, preview.next ?? "none predicted");
  });

  // ── Keyboard ───────────────────────────────────────────────────────────
  await report.step("Keyboard", async () => {
    await look(() => document.activeElement?.blur());
    await page.key("w");
    const opened = await look(() => !__smoke.ways().hidden);
    await page.key("w");
    const closed = await look(() => __smoke.ways().hidden);
    ok("W opens and closes Where next", opened && closed);
    await page.key(" ");
    await page.until(() => __smoke.s.phase === "paused", { what: "Space to pause" });
    await page.key(" ");
    await page.until(() => __smoke.s.phase === "playing", { what: "Space to play" });
    ok("Space pauses and plays", true);
    await page.key("1");
    ok("1 picks the first option (Continue)", (await cur()).selected === "continue");
  });

  // ── Where next ─────────────────────────────────────────────────────────
  let picked = new Set();
  await report.step("Where next", async () => {
    const e = await cur();
    const ways = e.options.filter((o) => o.kind === "input").length;
    const label = await look(() => __smoke.row().querySelector("[aria-label=Next] button[aria-expanded]").textContent);
    ok("The row's Where next button counts the ways on", label === "Where next · " + ways, label);
    if (!ways) return say("no ways on from this piece: the rest of Where next is not checked");
    await measure(`open Where next (${ways} rows)`, () => page.click(() => __smoke.row().querySelector("[aria-label=Next] button[aria-expanded]")));
    const geo = await look(() => {
      const w = __smoke.ways(),
        box = __smoke.box(w),
        inside = (el) => {
          if (!el || !el.offsetParent) return null;
          const b = __smoke.box(el);
          return b.width > 0 && b.left >= box.left - 0.5 && b.right <= box.right + 0.5 && b.top >= box.top - 0.5 && b.bottom <= box.bottom + 0.5 &&
            b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
        };
      return {
        open: !w.hidden,
        box,
        view: [innerWidth, innerHeight],
        close: inside(w.querySelector("button[aria-label=Close]")),
        filter: inside(w.querySelector("[aria-label='Filter options']")),
        filterHidden: w.querySelector("[aria-label='Filter options']").hidden,
        radios: [...w.querySelectorAll("[aria-label=Change] label")].map(inside),
        keep: inside(w.querySelector("label:has(input[type=checkbox])")),
        rows: w.querySelectorAll("ol button[aria-pressed]:not([aria-label])").length,
        count: w.querySelector("[aria-label='Option count']").textContent,
        from: w.querySelector("[aria-label='Options for']").textContent,
      };
    });
    ok("Where next opens with a row per way on", geo.open && geo.rows === ways, geo.rows + " rows, " + geo.count);
    const index = await look(() => __smoke.s.index);
    ok("…from the piece playing", geo.from === "from #" + (index + 1) + " · " + e.name, geo.from);
    ok("…and the window lies inside the viewport", geo.box.left >= 0 && geo.box.top >= 0 && geo.box.right <= geo.view[0] && geo.box.bottom <= geo.view[1], JSON.stringify(geo.box));
    ok("Its close button lies inside the window", geo.close === true);
    ok("Its timing radios lie inside the window", geo.radios.length === 2 && geo.radios.every((x) => x === true));
    ok("Its Keep open checkbox lies inside the window", geo.keep === true);
    if (geo.filterHidden) say("fewer than 8 ways on: no filter to check");
    else {
      ok("Its filter lies inside the window", geo.filter === true);
      const rows = await look(() => __smoke.rows());
      // A word from a row in the middle, so the filter has something to drop.
      const word = (rows[Math.floor(rows.length / 2)].music ?? "").split(/[\s·/]+/).filter((w) => w.length > 3).at(-1) ?? rows[0].music;
      await page.click(() => __smoke.ways().querySelector("[aria-label='Filter options']"));
      await page.type(word);
      await wait(200);
      const filtered = await look((w) => [...__smoke.ways().querySelectorAll("ol button[aria-pressed]:not([aria-label])")].map((b) => b.textContent.toLowerCase()), word);
      ok("The filter narrows the rows to those that match", filtered.length > 0 && filtered.length < rows.length && filtered.every((t) => t.includes(word.toLowerCase())), `"${word}": ${filtered.length} of ${rows.length}`);
      await page.key("Escape");
      await wait(100);
      const cleared = await look(() => ({ value: __smoke.ways().querySelector("[aria-label='Filter options']").value, rows: __smoke.ways().querySelectorAll("ol button[aria-pressed]:not([aria-label])").length, open: !__smoke.ways().hidden }));
      ok("Escape in the filter clears it and keeps the window open", cleared.value === "" && cleared.rows === rows.length && cleared.open);
    }
    // Pointing at a row shows the inputs it would set and where it lands.
    const rows = await look(() => __smoke.rows());
    const fits = rows.filter((r) => r.option && !r.option.elsewhere);
    // A way on that waits for a later point, so its marks stay up a while.
    const LATER = ["at the exit cue", "at the next custom cue", "at the next cue", "at the next bar"];
    const choose = (except) => {
      const pool = (fits.length ? fits : rows).filter((r) => !except.has(r.id) && r.option.needs.length <= 2);
      return LATER.map((sync) => pool.find((r) => r.option.sync === sync)).find(Boolean) ?? pool[0] ?? rows[0];
    };
    const first = choose(new Set());
    await page.click(() => [...__smoke.ways().querySelectorAll("[aria-label=Change] input")].find((i) => i.value === "soon"));
    const keepOn = await look(() => __smoke.ways().querySelector("input[type=checkbox]").checked);
    if (keepOn) await page.click(() => __smoke.ways().querySelector("input[type=checkbox]"));
    pointing(await measure("point at a row (as soon as)", () => page.hover((id) => __smoke.rowButton(id), first.id), { settle: 600 }));
    const pointed = await look(() => ({
      would: [...document.querySelectorAll("[data-would]:not([data-would=''])")].map((n) => n.closest("label").title + " → " + n.dataset.would),
      landings: __smoke.cur().landings,
    }));
    ok("Pointing at a row highlights the inputs it would set", pointed.would.length > 0, pointed.would.join("; "));
    ok("…and marks where it would land", pointed.landings.some((l) => l.kind === "pointed"), JSON.stringify(pointed.landings));

    const before = await look(() => ({ sync: __smoke.s.sync.groups, index: __smoke.s.index }));
    await measure("pick (as soon as the music allows)", () => page.click((id) => __smoke.rowButton(id), first.id));
    picked.add(first.id);
    // The music may already have moved on; the row picked from is read by number.
    const after = await look((i) => {
      const row = __smoke.entry(i + 1);
      return {
        sync: __smoke.s.sync.groups,
        open: !__smoke.ways().hidden,
        picked: row.querySelector("[aria-label='Picked option']").textContent,
        entry: __smoke.snap().entries[i],
        index: __smoke.s.index,
        names: __smoke.s.entries.map((e) => e.name),
      };
    }, before.index);
    const applied = first.option.needs.every((n) => after.sync[n.group] === n.value);
    ok("A pick as soon as the music allows changes the inputs at once", applied && first.option.needs.some((n) => before.sync[n.group] !== n.value), first.option.label + ", " + first.option.sync);
    ok("…shows on the row and selects the option", after.entry.selected === first.id && after.picked.startsWith("→ " + first.music), after.picked);
    ok("…and closes the window (Keep open unticked)", !after.open);
    if (after.index === before.index)
      ok("The pick is marked where it was made and where the music moves", after.entry.landings.some((l) => l.kind === "applied") && (first.option.sync === "at once" || after.entry.landings.some((l) => l.kind === "planned")), JSON.stringify(after.entry.landings));
    else ok("The music moved straight to the pick", after.names.at(-1).startsWith(first.music), after.names.at(-1));
  });

  // ── Seek-bar marks ─────────────────────────────────────────────────────
  await report.step("Seek-bar marks", async () => {
    const m = await look(() => {
      const e = __smoke.cur(),
        row = __smoke.row(),
        pct = (el) => parseFloat(el.style.left);
      return {
        e,
        points: [...row.querySelectorAll("[data-marker=decision]")].map(pct),
        entry: { hidden: row.querySelector("[data-marker=entry]").hidden, at: pct(row.querySelector("[data-marker=entry]")) },
        exit: { hidden: row.querySelector("[data-marker=exit]").hidden, at: pct(row.querySelector("[data-marker=exit]")) },
        anywhere: !row.querySelector("[data-marker=anywhere]").hidden,
        landings: ["planned", "held", "applied", "pointed"].map((k) => ({ kind: k, hidden: row.querySelector("[data-landing=" + k + "]").hidden, at: pct(row.querySelector("[data-landing=" + k + "]")) })),
      };
    });
    const { e } = m,
      pc = (s) => (100 * s) / e.duration;
    const want = e.points?.at ?? [];
    ok("A decision-point tick for each point in the snapshot, in place", m.points.length === want.length && want.every((t, i) => near(m.points[i], pc(t), 0.02)), want.length + " points" + (e.points?.anywhere ? ", anywhere" : ""));
    ok("Shading exactly when the piece can be left anywhere", m.anywhere === !!e.points?.anywhere);
    ok("Entry and exit cue ticks in place", (e.entry > 0 ? !m.entry.hidden && near(m.entry.at, pc(e.entry), 0.02) : m.entry.hidden) && (e.exit > 0 && e.exit < e.duration ? !m.exit.hidden && near(m.exit.at, pc(e.exit), 0.02) : m.exit.hidden), `entry ${e.entry.toFixed(2)} s, exit ${e.exit.toFixed(2)} s`);
    const shown = m.landings.filter((l) => !l.hidden);
    ok("A landing marker for each landing in the snapshot, in place", shown.length === e.landings.length && e.landings.every((l) => {
      const d = m.landings.find((x) => x.kind === l.kind);
      return !d.hidden && near(d.at, pc(l.at), 0.02);
    }), e.landings.map((l) => l.kind + " " + l.at.toFixed(2)).join(", ") || "none");
  });

  // ── A pick held back to the last decision point ────────────────────────
  await report.step("Held-back pick and Keep open", async () => {
    // Close to the end of the piece, so the point it waits for comes soon.
    let e = await cur();
    const to = Math.max(e.position + 1, (e.exit > 0 ? e.exit : e.duration) - 14);
    if (to < e.duration - 2) await page.drag(() => __smoke.row().querySelector("[type=range][aria-label^=Seek]"), to / e.duration, to / e.duration, 1);
    await wait(800);
    e = await cur();
    await page.click(() => __smoke.row().querySelector("[aria-label=Next] button[aria-expanded]"));
    await page.click(() => [...__smoke.ways().querySelectorAll("[aria-label=Change] input")].find((i) => i.value === "last"));
    const checked = await look(() => {
      const keep = __smoke.ways().querySelector("input[type=checkbox]");
      keep.focus();
      return keep.checked;
    });
    await page.key(" ");
    ok("Space toggles Keep open while it has focus",
      await look(() => __smoke.ways().querySelector("input[type=checkbox]").checked) !== checked);
    if (checked) await page.key(" ");
    const rows = await look(() => __smoke.rows());
    const pool = rows.filter((r) => r.option && !r.option.elsewhere && !picked.has(r.id));
    const row = pool.find((r) => r.option.sync && r.option.sync !== "at the exit cue") ?? pool[0] ?? rows.find((r) => !picked.has(r.id));
    if (!row) return say("no other way on to hold back");
    pointing(await measure("point at a row (last decision point)", () => page.hover((id) => __smoke.rowButton(id), row.id), { settle: 600 }));
    const before = await look(() => __smoke.s.sync.groups);
    await measure("held-back pick (last decision point)", () => page.click((id) => __smoke.rowButton(id), row.id));
    const held = await look(() => ({
      armed: __smoke.heldPick() && { at: __smoke.heldPick().at / 48000, boundary: __smoke.heldPick().heard / 48000 },
      now: __smoke.s.timeline.time / 48000,
      sync: __smoke.s.sync.groups,
      cur: __smoke.cur(),
      picked: __smoke.row().querySelector("[aria-label='Picked option']"),
      pickedText: __smoke.row().querySelector("[aria-label='Picked option']").textContent,
      waiting: __smoke.row().querySelector("[aria-label='Picked option']").hasAttribute("data-waiting"),
      open: !__smoke.ways().hidden,
      index: __smoke.s.index,
      entries: __smoke.s.entries.length,
      origin: __smoke.s.entries[__smoke.s.index].origin / 48000,
    }));
    if (!held.armed) {
      ok("A pick at the last decision point is held back", false, "made at once: waiting would gain nothing for " + row.option.label);
      return;
    }
    ok("A pick at the last decision point is held back", held.cur.waiting && row.option.needs.some((n) => held.sync[n.group] !== n.value), `${row.option.label}, lands at ${(held.armed.boundary - held.origin).toFixed(2)} s into the piece`);
    ok("…shown on the row as waiting", held.waiting && /at the last decision point/.test(held.pickedText), held.pickedText);
    ok("…with a held marker where it will be heard", held.cur.landings.some((l) => l.kind === "held" && near(l.at, held.armed.boundary - held.origin, 0.01)));
    ok("Keep open keeps the window open after the pick", held.open);
    // Wait for it to be made and for the music to move.
    const wait_s = held.armed.boundary - held.now + 10;
    const landed = await page.until((n) => __smoke.s.entries.length > n && __smoke.s.index >= n && !__smoke.heldPick() && {
      entered: __smoke.s.entries[n].enteredAt / 48000,
      made: __smoke.s.timeline.commands.filter((c) => c.by === "pick").at(-1)?.at / 48000,
      sync: __smoke.s.sync.groups,
      name: __smoke.s.entries[n].name,
    }, { timeout: wait_s * 1000, every: 200, what: "the held-back pick to land" }, held.entries);
    ok("The held-back pick lands on the point it reported", near(landed.entered, held.armed.boundary, 0.05) && row.option.needs.every((n) => landed.sync[n.group] === n.value),
      `reported ${held.armed.boundary.toFixed(3)} s, entered ${landed.entered.toFixed(3)} s, made at ${landed.made?.toFixed(3)} s`);
    await wait(500);
    const follows = await look(() => ({ open: !__smoke.ways().hidden, from: __smoke.ways().querySelector("[aria-label='Options for']").textContent, index: __smoke.s.index, name: __smoke.cur().name }));
    ok("Kept open, the window follows the new piece", follows.open && follows.from === "from #" + (follows.index + 1) + " · " + follows.name, follows.from);
    // An earlier row opens the window on that piece; Follow playback returns.
    const earlier = await look(() => {
      const b = [...document.querySelectorAll("[data-entry]:not([aria-current]) [aria-label=Next] button[aria-expanded]")].find((x) => !x.hidden);
      if (b) b.dataset.smokeEarlier = "1";
      return b && b.closest("[data-entry]").dataset.entry;
    });
    if (earlier) {
      await page.click(() => document.querySelector("[data-smoke-earlier]"));
      const pinned = await look(() => ({ from: __smoke.ways().querySelector("[aria-label='Options for']").textContent, follow: !!__smoke.button("Follow playback", __smoke.ways()) }));
      ok("Opened from an earlier row, it shows that piece with Follow playback", pinned.from.startsWith("from #" + earlier + " · ") && pinned.follow, pinned.from);
    } else say("no earlier row with ways on");
    if (earlier) await page.click(() => __smoke.button("Follow playback", __smoke.ways()));
    ok("Follow playback returns to the piece playing", (await look(() => __smoke.ways().querySelector("[aria-label='Options for']").textContent)) === follows.from);
    // Audition a row: it plays, the log and the playhead's piece stay as
    // they are, and playback comes back when it is stopped.
    const state = () => look(() => JSON.stringify([__smoke.s.timeline.commands, __smoke.s.marks, __smoke.s.entries.length]));
    const log0 = await state();
    await page.click(() => __smoke.ways().querySelector("li button[aria-label^='Audition ']"));
    const on = await page.until(() => __smoke.snap().audition && __smoke.ways().querySelector("button[aria-label^='Audition '][aria-pressed=true]") && { phase: __smoke.s.phase }, { timeout: 15000, what: "the audition to start" }).catch(() => null);
    ok("The audition button plays a row while playback steps aside", !!on && on.phase === "paused" && (await look(() => __smoke.ctx())) === "running");
    await wait(1500);
    await page.click(() => __smoke.ways().querySelector("button[aria-label^='Audition '][aria-pressed=true]"));
    await page.until(() => !__smoke.snap().audition && __smoke.s.phase === "playing", { timeout: 10000, what: "playback to come back" });
    ok("Stopping it returns to playback with the log untouched", (await state()) === log0);
    // Undo takes the last pick back; redo restores it.
    const undoable = await look(() => ({ undo: !__smoke.button("↶ Undo").disabled, entries: __smoke.s.entries.length, commands: __smoke.s.timeline.length }));
    await measure("undo", () => page.click(() => __smoke.button("↶ Undo")));
    const undone = await look(() => ({ entries: __smoke.s.entries.length, commands: __smoke.s.timeline.length, phase: __smoke.s.phase, redo: !__smoke.button("↷ Redo").disabled }));
    ok("Undo takes back the last change and keeps playing", undoable.undo && undone.commands < undoable.commands && undone.phase === "playing" && undone.redo, `${undoable.commands} → ${undone.commands} commands, ${undoable.entries} → ${undone.entries} entries`);
    await measure("redo", () => page.click(() => __smoke.button("↷ Redo")));
    const redone = await look(() => ({ entries: __smoke.s.entries.length, commands: __smoke.s.timeline.length }));
    ok("Redo brings it back", redone.commands === undoable.commands && redone.entries === undoable.entries);
    await page.click(() => __smoke.ways().querySelector("button[aria-label=Close]"));
    ok("The close button closes it", await look(() => __smoke.ways().hidden));
  });

  // ── Game Inputs ────────────────────────────────────────────────────────
  await report.step("Game Inputs", async () => {
    const timing = (label) => page.click(l => [...document.querySelectorAll('[aria-label="Changes apply"] label')].find(segment => segment.textContent === l), label);
    // A condition whose change moves the music: one an option of this piece sets.
    const pickChange = async (prefer) => {
      const e = await cur();
      const ins = e.options.filter((o) => o.kind === "input" && !o.elsewhere && o.needs.length === 1);
      const o = ins.find(prefer) ?? ins[0];
      return o && { name: o.needs[0].name, group: o.needs[0].group, value: o.needs[0].value, valueName: o.needs[0].valueName, sync: o.sync };
    };
    for (const [mode, label] of [["now", "At once"], ["beat", "Next beat"], ["bar", "Next bar"], ["last", "Last decision point"]]) {
      await timing(label);
      const c = await pickChange(() => true);
      if (!c) break;
      const was = await look((g) => __smoke.s.sync.groups[g] ?? "", c.group);
      await measure(`Game Input change (${label})`, () => look((n, v) => __smoke.select(n, v), c.name, c.value));
      // And back, so the music is where it was.
      if (was) await look((n, v) => __smoke.select(n, v), c.name, was);
      ok(`"Changes apply: ${label}" is set`, (await snap()).inputTiming === mode);
    }
    // Next bar: a change that would be heard sooner is held for the bar. The
    // changes above each moved the music and back: until the last of them has
    // landed, the piece playing is on its way out and has no bar left to hold
    // a change for (it would be made at once).
    await timing("Next bar");
    // A last-decision-point change can wait until a long piece's exit cue.
    const piece = await cur();
    const remaining = (piece.exit || piece.duration) - piece.position;
    await page.until(() => __smoke.settled(12), {
      timeout: Math.max(60000, (remaining + 30) * 1000), every: 200, what: "the music to settle after the changes",
    });
    let c = await pickChange((o) => o.sync === "at once" || o.sync === "at the next beat");
    if (!c || !["at once", "at the next beat"].includes(c.sync)) {
      // Nothing moves faster than a bar: an unused input changes only the
      // mix, and that is made on the bar itself.
      const idle = await look(() => __smoke.snap().conditions.filter((x) => x.relevant === false && x.options.length > 1).map((x) => ({ name: x.name, group: x.id, value: x.options.find((o) => o.id !== x.value).id, valueName: x.options.find((o) => o.id !== x.value).name })));
      c = idle[0];
      if (c) {
        if (await look(() => /Show unused/.test(__smoke.unused()?.textContent ?? ""))) await page.click(() => __smoke.unused());
        say("no change here is heard sooner than a bar: using unused input " + c.name);
      }
    }
    if (!c) say("no input to hold for the next bar");
    else {
      await look((n, v) => __smoke.select(n, v), c.name, c.value);
      const q = await look((g) => ({
        queued: __smoke.s.queued && { at: __smoke.s.queued.at, heard: __smoke.s.queued.heard },
        engine: __smoke.s.sync.groups[g] ?? null,
        shown: __smoke.snap().conditions.find((x) => x.id === g),
        waiting: __smoke.cond(__smoke.snap().conditions.find((x) => x.id === g)?.name)?.hasAttribute("data-waiting"),
        landings: __smoke.cur().landings,
        origin: __smoke.s.entries[__smoke.s.index].origin,
      }), c.group);
      ok("With Next bar, a select change is held back", !!q.queued && q.engine !== c.value && q.shown?.value === c.value, c.name + " → " + c.valueName);
      ok("…shown as waiting on Game Inputs", q.waiting === true);
      ok("…with a held marker on the seek bar", q.queued && q.landings.some((l) => l.kind === "held" && near(l.at, (q.queued.heard - q.origin) / 48000, 0.01)));
      if (q.queued) {
        // Made when the session said, and heard on the bar: the transition
        // it planned (in some entry's history) leaves at that point.
        const made = await page.until((g, heard) => !__smoke.s.queued && __smoke.s.sync.groups[g] !== undefined && {
          value: __smoke.s.sync.groups[g],
          command: __smoke.s.timeline.commands.filter((x) => x.by === "input" && x.input?.includes(g)).at(-1)?.at,
          planned: __smoke.s.entries.flatMap((e) => e.history.filter((h) => h.when != null).map((h) => Math.round(e.origin + h.when * 48000)))
            .filter((t) => Math.abs(t - heard) <= 48),
        }, { timeout: 20000, every: 50, what: "the held change to be made" }, c.group, q.queued.heard);
        const mixOnly = q.queued.at === q.queued.heard;
        ok("…and made on the bar", made.value === c.value && made.command === q.queued.at && (mixOnly || made.planned.length > 0),
          `made at ${(made.command / 48000).toFixed(3)} s, heard at ${(q.queued.heard / 48000).toFixed(3)} s` + (mixOnly ? " (changes the mix only)" : ""));
      }
    }
    await timing("At once");
    // A slider drag: one input event per move, one parameter change.
    const params = (await snap()).parameters.filter((p) => p.max > p.min);
    const p = params.find((x) => /FPS Intensity|Enemies/.test(x.name)) ?? params[0];
    if (!p) return say("no parameter slider to drag");
    const from = (p.value - p.min) / (p.max - p.min);
    const to = from < 0.5 ? 0.75 : 0.2;
    const drag = await measure(`slider drag (8 moves)`, () => page.drag((n) => __smoke.cond(n).querySelector("input[type=range]"), from, to, 8, p.name));
    const inputs = drag.events.filter((x) => x.type === "input");
    timings.pop();
    timings.push({ label: "slider drag, per input event", ms: median(inputs.map((x) => x.ms)), max: Math.max(...inputs.map((x) => x.ms)), options: drag.options, entries: drag.entries, spans: drag.spans });
    const after = await look((id) => ({ p: __smoke.snap().parameters.find((x) => x.id === id), history: __smoke.cur().history.map((h) => h.text), all: __smoke.snap().entries.flatMap((e) => e.history.map((h) => h.text)) }), p.id);
    const expect = p.min + to * (p.max - p.min);
    ok("A slider drag changes the parameter", after.p && near(after.p.value, expect, (p.max - p.min) * 0.05), `${p.name} ${p.value} → ${after.p?.value.toFixed(1)} over ${inputs.length} input events`);
    ok("…and the log shows it as one change", after.all.filter((t) => t.startsWith("You set · " + p.name)).length === 1, after.all.filter((t) => t.startsWith("You set · " + p.name)).join(" | "));
    await page.dblclick((n) => __smoke.cond(n).querySelector("input[type=range]"), p.name);
    await wait(200);
    const reset = await look((id) => __smoke.snap().parameters.find((x) => x.id === id), p.id);
    ok("Double-clicking the slider returns it to its default", reset && reset.value === p.initial, `${p.name} ${reset?.value} (default ${p.initial})`);
  });

  // ── A start with an input set before Play ──────────────────────────────
  await report.step("Start setting kept", async () => {
    await page.click(() => __smoke.button("Reset"));
    await page.until(() => __smoke.s.phase === "setup", { what: "reset" });
    ok("Reset returns to set-up with an empty log", (await snap()).entries.length === 0);
    const options = await look(() => __smoke.optionsOf("Combat Intensity"));
    const combat = options.find((o) => /combat/i.test(o.name));
    if (!combat) return say("no Combat Intensity input in this catalog");
    await look((v) => __smoke.select("Combat Intensity", v), combat.value);
    await page.click(() => __smoke.button("Begin"));
    await page.until(() => __smoke.s.phase === "playing" && __smoke.s.entries.length > 0, { timeout: 30000, what: "Music Logic to begin" });
    await wait(5000);
    const r = await look((v) => {
      const c = __smoke.snap().conditions.find((x) => x.name === "Combat Intensity");
      return { shown: c?.valueName, engine: __smoke.s.sync.groups[c?.id], kept: __smoke.snap().entries.flatMap((e) => e.history.map((h) => h.text)).filter((t) => /start setting kept/.test(t)), entries: __smoke.snap().entries.map((e) => e.name) };
    }, combat.value);
    ok("An input chosen in set-up is still in force a few seconds in", r.shown === combat.name && String(r.engine) === combat.value, `Combat Intensity ${r.shown}; ${r.entries.join(" → ")}${r.kept.length ? "; " + r.kept[0] : ""}`);
  });

  // ── From the Library ───────────────────────────────────────────────────
  await report.step("Play in Music Logic from the Library", async () => {
    const entries = (await snap()).entries.length;
    await page.click(() => document.querySelector("[aria-label=View] input[value=library]"));
    await wait(300);
    const kept = await look(() => ({ phase: __smoke.s.phase, entries: __smoke.s.entries.length, sounding: window.scMusic.host.sounding.size }));
    ok("Switching to the Library pauses Music Logic and keeps its log", kept.phase === "paused" && kept.entries === entries, JSON.stringify(kept));
    await page.click(() => document.querySelector("[aria-label='Search tracks']"));
    await page.type("Combat");
    await wait(500);
    // The docs' example first, else any combat piece the Library can hand over.
    const candidates = await look(() =>
      [...document.querySelectorAll("[aria-label='Track list'] input[type=radio]")].map((r) => ({ value: r.value, text: r.closest("label")?.textContent ?? r.parentElement.textContent }))
        .filter((r) => /combat\s*\d/i.test(r.text)));
    const rank = (c) => (/TSG Solo/.test(c.text) ? 2 : 0) + (/FPS\/EVA.*Ambient\/Combat 1/.test(c.text) ? 1 : 0);
    candidates.sort((a, b) => rank(b) - rank(a));
    let chosen = null;
    for (const c of candidates.slice(0, 20)) {
      await page.click((v) => document.querySelector(`[aria-label='Track list'] input[value="${CSS.escape(v)}"]`).closest("label") ?? document.querySelector(`[aria-label='Track list'] input[value="${CSS.escape(v)}"]`), c.value);
      await wait(400);
      if (await look(() => !!__smoke.button("Play in Music Logic"))) {
        chosen = c;
        break;
      }
    }
    if (!chosen) return ok("A combat piece in the Library offers Play in Music Logic", false, candidates.length + " candidates");
    if (!await look(() => !!document.querySelector("[aria-label='Track details'] [title='Click to seek']")))
      await page.click(() => [...document.querySelectorAll("button[aria-expanded]")].find(b => b.textContent.includes("Timeline & Clips")));
    await page.click(() => document.querySelector("[aria-label='Track details'] [title='Click to seek']"));
    // The seek bar reads the position on the next frame.
    ok("Seeking the paused Library timeline updates the transport", await page.until(() => {
      const seek = document.querySelector("[aria-label='Track details'] [aria-label=Seek]");
      return Math.abs(seek.valueAsNumber / Number(seek.max) - 0.5) < 0.02 &&
        seek.parentElement.querySelector("[role=timer]").textContent.split(" / ")[0] !== "0:00";
    }, { timeout: 2000, what: "the transport to follow the seek" }).catch(() => false));
    const name = await look(() => document.querySelector("[aria-label='Track details'] h2")?.textContent ?? "");
    await measure("begin() from the Library (Play in Music Logic)", async () => {
      await page.click(() => __smoke.button("Play in Music Logic"));
      await page.until(() => __smoke.s.phase === "playing" && __smoke.s.entries.length > 0, { timeout: 60000, what: "the Library handoff" });
    }, { settle: 100, later: true });
    await page.until(() => window.scMusic.host.sounding.size > 0, { timeout: 30000, what: "audio to start" });
    only("open", "begin() from the Library: open(), with its search");
    const first = await look(() => ({ want: __smoke.s.library?.segmentId, got: __smoke.s.entries[0]?.segmentId, name: __smoke.s.entries[0]?.name, log: __smoke.s.log.map((l) => l.text), combat: __smoke.snap().conditions.find((x) => x.name === "Combat Intensity")?.valueName }));
    ok("Play in Music Logic starts with the chosen piece", first.want && first.got === first.want && !first.log.some((t) => /did not come up/.test(t)), `${name}: ${first.name}`);
    await wait(5000);
    const later = await look(() => ({ index: __smoke.s.index, seg: __smoke.s.entries[__smoke.s.index]?.segmentId, entries: __smoke.s.entries.map((e) => e.name), combat: __smoke.snap().conditions.find((x) => x.name === "Combat Intensity")?.valueName }));
    ok("…and stays on it", later.seg === first.want && later.combat === first.combat, `${later.entries.join(" → ")}; Combat Intensity ${later.combat}`);

    // The docs' session picture: raise Combat Intensity and the music moves
    // on, the piece left fading out under the new one.
    const options = await look(() => __smoke.optionsOf("Combat Intensity"));
    const next = options.find((o) => /combat\s*2/i.test(o.name) && o.name !== first.combat) ?? options.find((o) => /combat/i.test(o.name) && o.name !== first.combat);
    if (!next) return;
    await look(() => __smoke.ways().hidden || __smoke.ways().querySelector("button[aria-label=Close]").click());
    await look((v) => __smoke.select("Combat Intensity", v), next.value);
    const moved = await page.until((n) => __smoke.s.entries.length > n && __smoke.s.index >= n, { timeout: 60000, every: 50, what: "the music to move" }, later.entries.length).catch(() => false);
    ok("Raising Combat Intensity moves the music on", !!moved, "Combat Intensity → " + next.name);
    if (!moved) return;
    const fade = await page.until(() => {
      const tags = [...document.querySelectorAll("[data-entry]:not([aria-current]) span")].filter((t) => t.textContent === "Fading out" && !t.hidden).length;
      const fading = __smoke.snap().entries.filter((e) => e.fading).length;
      return (tags || fading) && { tags, fading };
    }, { timeout: 4000, every: 50, what: "a fade" }).catch(() => null);
    if (fade) ok("The piece left shows Fading out while it fades under the new one", fade.tags === fade.fading, JSON.stringify(fade));
    else say("the transition has no fade-out to show");
    // Audio not decoded in time starts late, part-way in (music-host.js):
    // how late the new piece was here.
    const t0 = Date.now();
    const sounding = await page.until(() => {
      const s = __smoke.s;
      return window.scMusic.host.sounding.has(s.epoch.n + ":" + s.entries[s.index].voice);
    }, { timeout: 15000, every: 50, what: "the new piece's audio" }).catch(() => false);
    say(sounding ? `the new piece was heard ${((Date.now() - t0) / 1000).toFixed(1)} s after it became current` : "the new piece was still not heard 15 s after it became current");
    await wait(500);
    await shot("music-logic-session.png");
  });

  // ── Saving, loading and rendering ──────────────────────────────────────
  await report.step("Save Log, Load Log and download render", async () => {
    await look(() => __smoke.ways() && (__smoke.ways().hidden = true));
    const before = await look(() => ({ entries: __smoke.s.entries.map((e) => [e.segmentId, e.name]), commands: __smoke.s.timeline.commands.length }));
    await measure("Save Log", () => page.click(() => __smoke.button("Save Log")));
    const saved = await look(async () => {
      const d = __smoke.downloads.at(-1);
      return d && { name: d.name, text: await __smoke.blobs.get(d.url).text() };
    });
    ok("Save Log offers Music Logic log.json", saved?.name === "Music Logic log.json" && saved.text.length > 0, saved && saved.text.length + " bytes");
    if (!saved) return;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "scmusic-smoke-log-"));
    try {
      const file = path.join(dir, "Music Logic log.json");
      await fs.writeFile(file, saved.text);
      await look(() => __smoke.arm("Load Log"));
      await page.setFiles("section[aria-label='Music Logic'] input[type=file]", [file]);
      await page.until(() => __smoke.s.phase === "paused" && /^Loaded/.test(document.querySelector("header [role=status]").textContent), { timeout: 30000, what: "the log to load" }).catch(async error => {
        const detail = await look(() => document.querySelector("header [role=status]").textContent);
        throw Error(error.message + " (" + detail + ")");
      });
      const a = await look(() => __smoke.take());
      record("Load Log", NaN, a);
      only("loadLog", "Load Log: loadLog()");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
    const after = await look(() => ({ entries: __smoke.s.entries.map((e) => [e.segmentId, e.name]), commands: __smoke.s.timeline.commands.length, at: __smoke.s.index }));
    ok("Load Log round-trips the entries", JSON.stringify(after.entries) === JSON.stringify(before.entries) && after.commands === before.commands,
      `${after.entries.length} entries, ${after.commands} commands, paused at #${after.at + 1}`);
    const r = await look(async () => {
      const t0 = performance.now();
      const [l, rr] = await __smoke.proto.render.call(__smoke.s);
      const ms = performance.now() - t0;
      const stats = (b) => {
        const x = new Float32Array(b);
        let peak = 0,
          sum = 0;
        for (const v of x) {
          peak = Math.max(peak, Math.abs(v));
          sum += v * v;
        }
        return { n: x.length, peak, rms: Math.sqrt(sum / Math.max(1, x.length)) };
      };
      return { ms, left: stats(l), right: stats(rr), log: __smoke.snap().timeline.duration };
    });
    record("session.render(), whole log (async: decoding and mixing off the main thread too)", r.ms, { entries: after.entries.length });
    ok("The download render is stereo and not silent", r.left.n > 0 && r.left.n === r.right.n && r.left.peak > 0.001 && r.right.peak > 0.001,
      `${(r.left.n / 48000).toFixed(1)} s (log ${r.log.toFixed(1)} s), peak ${r.left.peak.toFixed(3)}/${r.right.peak.toFixed(3)}, rms ${r.left.rms.toFixed(4)}`);
    // The button only opens the format dialog; nothing renders until Save.
    await page.click(() => __smoke.button("↓ Export mix"));
    const dialog = await look(() => __smoke.exportDialog()?.open ?? false);
    if (dialog) await look(() => __smoke.exportDialog().close());
    ok("↓ Export mix opens the format dialog", dialog);
  });

  // ── Replaying and branching ────────────────────────────────────────────
  await report.step("Replay and branch", async () => {
    const s0 = await snap();
    if (s0.entries.length < 2) return say("a log of one entry: nothing to replay");
    const value = () => look(() => __smoke.snap().conditions.find((c) => c.name === "Combat Intensity")?.valueName);
    // Loaded logs open paused on the first entry.
    const at = async (i, seconds) => {
      const d = s0.entries[i].duration;
      await page.drag((n) => __smoke.entry(n)
        .querySelector("[type=range][aria-label^=Seek]"), seconds / d, seconds / d, 1, i + 1);
      await wait(300);
      return value();
    };
    // Early in the first piece, and a little after the second one entered
    // (its bar can start well before that: a lead-in, or a "same time"
    // entry part-way into the piece).
    const entered = await look(() => (__smoke.s.entries[1].enteredAt - __smoke.s.entries[1].origin) / 48000);
    const first = await at(0, 1),
      second = await at(1, Math.min(entered + 2, s0.entries[1].duration - 1));
    ok("Seeking an earlier piece makes it the current row", (await look(() => __smoke.s.index)) === 1 && (await at(0, 1)) === first && (await look(() => __smoke.s.index)) === 0);
    ok("Paused, Game Inputs show the values recorded at the playhead", (await look(() => __smoke.s.phase)) === "paused" && first !== second, `#1: ${first}, #2: ${second}`);
    // A change made inside an earlier entry branches the log there.
    await at(0, 1);
    const other = (await look(() => __smoke.optionsOf("Combat Intensity"))).find((o) => o.name !== first && o.value);
    await look((v) => __smoke.select("Combat Intensity", v), other.value);
    const branched = await look(() => ({ entries: __smoke.s.entries.length, value: __smoke.snap().conditions.find((c) => c.name === "Combat Intensity")?.valueName }));
    ok("A Game Input changed inside an earlier entry drops what followed", branched.entries === 1 && branched.value === other.name, `${s0.entries.length} → ${branched.entries} entries, Combat Intensity ${branched.value}`);
  });

  printTimings(timings);
}

// Where an action's time went: the session methods it spent most in.
function breakdown(spans, total) {
  const by = new Map();
  for (const s of spans) {
    const had = by.get(s.name) ?? { ms: 0, n: 0, depth: s.depth };
    had.ms += s.ms;
    had.n++;
    had.depth = Math.min(had.depth, s.depth);
    by.set(s.name, had);
  }
  return [...by]
    .filter(([, v]) => v.ms >= Math.max(1, total * 0.1))
    .sort((a, b) => b[1].ms - a[1].ms)
    .slice(0, 6)
    .map(([name, v]) => name + " " + (v.n > 1 ? v.n + "×" + (v.ms / v.n).toFixed(1) : v.ms.toFixed(1)))
    .join(", ");
}

function printTimings(timings) {
  console.log("\nMain-thread time (ms; ! over a frame, 16 ms; !! over 50 ms)\n");
  const rows = timings.map((t) => [
    t.label,
    Number.isFinite(t.ms) ? t.ms.toFixed(1) + (t.max != null ? " (max " + t.max.toFixed(1) + ")" : "") : "n/a",
    t.ms > LONG || t.max > LONG ? "!!" : t.ms > FRAME || t.max > FRAME ? "!" : "",
    String(t.options ?? ""),
    String(t.entries ?? ""),
    breakdown(t.spans ?? [], t.ms),
  ]);
  const head = ["operation", "ms", "", "options", "log", "spent in"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => (i === 5 ? c : c.padEnd(w[i]))).join("  ");
  console.log(line(head));
  for (const r of rows) console.log(line(r));

}
