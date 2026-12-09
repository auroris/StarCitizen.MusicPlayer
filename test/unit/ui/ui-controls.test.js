import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { seekBar } from "../../../src/ui/primitives/seek-bar.ts";
import { gainFader } from "../../../src/ui/primitives/gain-fader.ts";
import { mixerStrip } from "../../../src/ui/library/mixer-view.ts";
import { levelMeter } from "../../../src/ui/primitives/level-meter.ts";
import { segmented, tabList } from "../../../src/ui/primitives/choices.ts";

test("seek bars preview independently and commit only on native change", () =>
  withFakeDom(() => {
    const commits = [];
    const first = seekBar("First", value => commits.push(value));
    const second = seekBar("Second", () => assert.fail("unexpected seek"));
    const root = document.createElement("div");
    root.append(first.input, first.time, second.input, second.time);
    first.input.dispatch("pointerdown", { button: 2 });
    assert.equal(first.update(2, 60), true);
    second.update(3, 90);
    first.input.dispatch("pointerdown", { button: 0 });
    first.input.value = "17";
    first.input.oninput();
    first.update(4, 62);
    second.update(5, 90);
    assert.equal(first.time.textContent, "0:17 / 1:00");
    assert.equal(first.input.value, "17");
    assert.equal(second.time.textContent, "0:05 / 1:30");
    first.input.dispatch("pointerup");
    first.input.onchange();
    for (const event of ["pointercancel", "blur", "lostpointercapture"]) {
      first.input.dispatch("pointerdown", { button: 0 });
      first.input.dispatch(event);
      assert.equal(first.update(4, 62), true);
      assert.equal(first.time.textContent, "0:04 / 1:02");
    }
    // Keyboard adjustments emit input and change without a pointer gesture.
    first.input.value = "8";
    first.input.oninput();
    first.input.onchange();
    assert.deepEqual(commits, [17, 8]);
  }));

test("gain fader distinguishes pointer snapping, keyboard steps, unity and authored reset", () =>
  withFakeDom(() => {
    const events = [];
    const { input, value, update } = gainFader("Bass", {
      level: -6, base: -6, resettable: true,
      onLevel: db => events.push(db), onCommit: () => events.push("commit"),
      onReset: () => events.push("reset"),
    });
    input.onpointerdown();
    input.value = "0.5";
    input.oninput();
    input.onchange();
    input.onkeydown();
    input.value = "0.5";
    input.oninput();
    assert.equal(value.textContent, "+0.5 dB");
    assert.ok(value.classList.contains("gain-edited"));
    input.oncontextmenu({ preventDefault() {} });
    value.onkeydown({ key: "Enter", preventDefault() {} });
    assert.equal(value.textContent, "-6.0 dB");
    assert.equal(value.classList.contains("gain-edited"), false);
    assert.deepEqual(events, [0, "commit", 0.5, 0, "commit", "reset", "commit"]);
    update(-Infinity, false, -6);
    assert.equal(input.getAttribute("aria-valuetext"), "−∞ dB");
    update(-12, true, 18);
    assert.equal(input.max, "18", "an input's max is a string");
    assert.equal(value.textContent, "+18.0 dB");
    assert.equal(value.title, "Applied gain before master volume: -12.0 dB\nClick to reset to -6.0 dB");
    update(18, true, 18);
    assert.equal(value.title, "Click to reset to -6.0 dB");
  }));

test("gain fader commits a drag released at its starting value, once per gesture", () =>
  withFakeDom(() => {
    const events = [];
    const { input } = gainFader("Bass", {
      level: -6, base: -6, resettable: false,
      onLevel: db => events.push(db), onCommit: () => events.push("commit"),
    });
    // Out and back: a native range fires no change, but onLevel already ran.
    input.onpointerdown();
    input.value = "-3";
    input.oninput();
    input.value = "-6";
    input.oninput();
    input.onpointerup();
    assert.deepEqual(events, [-3, -6, "commit"]);
    // A drag that ends elsewhere fires change too: still one commit.
    events.length = 0;
    input.onpointerdown();
    input.value = "-4";
    input.oninput();
    input.onpointerup();
    input.onchange();
    assert.deepEqual(events, [-4, "commit"]);
    // A click on the thumb that moves nothing commits nothing.
    events.length = 0;
    input.onpointerdown();
    input.onpointerup();
    assert.deepEqual(events, []);
  }));

test("level meters cap their fill and clear hot and clip states as peaks fall", () =>
  withFakeDom(() => {
    const { root, update } = levelMeter("Master left");
    const fill = root.children[0];
    for (const [peak, height, hot, clip] of [
      [0.8, "80%", true, false], [1, "100%", false, true],
      [1.5, "100%", false, true], [0, "0%", false, false],
    ]) {
      update(peak);
      assert.equal(fill.style.height, height);
      assert.equal(fill.classList.contains("hot"), hot);
      assert.equal(fill.classList.contains("clip"), clip);
    }
  }));

test("segmented choices require two or more options", () =>
  withFakeDom(() => {
    for (const options of [[], [["now", "Now"]]]) {
      assert.throws(() => segmented("Timing", options, () => {}), RangeError);
    }
  }));

test("segmented radios select one option within their group", () =>
  withFakeDom(() => {
    const options = [["now", "Now"], ["beat", "Beat"]];
    let picked;
    const choices = segmented("Timing", options, value => { picked = value; });
    const other = segmented("Other", options, () => {});
    const [now, beat] = choices.querySelectorAll("input");
    assert.notEqual(now.name, other.querySelector("input").name);
    choices.set("now");
    assert.equal(now.checked, true);
    assert.equal(beat.type, "radio");
    beat.checked = true;
    beat.onchange();
    assert.equal(now.checked, false);
    assert.equal(picked, "beat");
  }));

test("segmented checkboxes report all selected IDs, including an empty selection", () =>
  withFakeDom(() => {
    let picked;
    const choices = segmented("Tracks", [[1, "A"], [2, "B"], [3, "C"]],
      value => { picked = value; }, { multiple: true });
    const [first, second, third] = choices.querySelectorAll("input");
    assert.equal(second.type, "checkbox");
    choices.set([1, 3]);
    second.checked = true;
    second.onchange();
    assert.deepEqual(picked, [1, 2, 3]);
    choices.set([3]);
    assert.equal(first.checked, false);
    third.checked = false;
    third.onchange();
    assert.deepEqual(picked, []);
  }));

test("tab navigation wraps and focuses the selected tab after the pane redraws", () =>
  withFakeDom(() => {
    const options = [["a", "First", 0], ["b", "Second", 1], ["c", "Third", 2]];
    const pane = document.createElement("div");
    let focused;
    pane.querySelector = () => pane.find(node => node.getAttribute("aria-selected") === "true");
    function select(id) {
      const tabs = tabList("Versions", options, id, select, pane);
      pane.replaceChildren(tabs);
      for (const button of tabs.children) button.focus = () => { focused = button; };
    }
    select("a");
    for (const [key, expected] of [["ArrowLeft", 2], ["ArrowRight", 0], ["End", 2], ["Home", 0]]) {
      pane.querySelector().onkeydown({ key, preventDefault() {} });
      assert.equal(focused, pane.children[0].children[expected]);
      assert.equal(focused.tabIndex, 0);
    }
  }));

test("the master strip displays both channels and lights CLIP when either peaks", () =>
  withFakeDom(() => {
    let update;
    const strip = mixerStrip("Master", null, {
      level: 0, base: 0, registerMeters: display => { update = display; },
    });
    const left = strip.find(node => node.getAttribute("aria-label") === "Master level left");
    const right = strip.find(node => node.getAttribute("aria-label") === "Master level right");
    const light = strip.find(node => node.id === "clip-light");
    assert.equal(strip.querySelector(".release-gain"), null);
    for (const [l, r] of [[1, 0.4], [0.2, 1], [0, 0]]) {
      update(key => ({ left: l, right: r })[key]);
      assert.equal(left.style.height, l * 100 + "%");
      assert.equal(right.style.height, r * 100 + "%");
      assert.equal(light.classList.contains("over"), l >= 1 || r >= 1);
    }
  }));

test("each layer shows R for an explicit gain override, including at unity", () =>
  withFakeDom(async () => {
    let update, releases = 0;
    const strip = mixerStrip("L1", "track", {
      base: 0, level: 0, registerMeters() {}, registerLevel(fn) { update = fn; },
      onRelease() { releases++; },
    });
    const release = strip.querySelector(".release-gain");
    assert.equal(release.hidden, true);
    update(0, true, 0);
    assert.equal(release.hidden, false);
    await release.click();
    assert.equal(releases, 1);
    update(-12, false, 0);
    assert.equal(release.hidden, true);
  }));

// A range input steps from its min: value = min + n·step (fake-dom models
// this). The fader's min is min(-96, base) and its step 0.5.
const unitySnap = (base) => {
  const levels = [];
  const { input } = gainFader("Bass", { level: base, base, resettable: true, onLevel: (db) => levels.push(db) });
  input.onpointerdown();
  input.value = "0.4"; // a drag ending next to unity
  input.oninput();
  return { input, levels };
};

test("gain fader: a drag near unity snaps to exactly 0 dB when the base is on the 0.5 dB grid", () =>
  withFakeDom(() => {
    for (const base of [-6, -96, -100]) {
      const { input, levels } = unitySnap(base);
      assert.deepEqual([input.value, levels], ["0", [0]], "base " + base);
    }
  }));

test("gain fader: a drag near unity snaps to exactly 0 dB when the base is below -96 dB off the grid", { todo: "src/ui/primitives/gain-fader.ts: min = min(-96, base) puts the steps off 0 (bug)" }, () =>
  withFakeDom(() => {
    // -96.3 dB: min becomes -96.3, so the steps run ..., -0.3, +0.2, ...
    const { input, levels } = unitySnap(-96.3);
    assert.deepEqual(levels, [0], "onLevel gets 0 dB, not the step next to it");
    assert.equal(input.value, "0", "the thumb sits on 0 dB");
  }));

test("gain fader: right-click puts the thumb on 0 dB too when the base is below -96 dB off the grid", { todo: "src/ui/primitives/gain-fader.ts: 0 dB is not a step when min is off the 0.5 dB grid (bug)" }, () =>
  withFakeDom(() => {
    const levels = [];
    const { input, value } = gainFader("Bass", { level: -96.3, base: -96.3, resettable: true, onLevel: (db) => levels.push(db) });
    input.oncontextmenu({ preventDefault() {} });
    assert.deepEqual([levels, value.textContent], [[0], "0.0 dB"], "the level and its readout say 0 dB");
    assert.equal(input.value, "0", "and the thumb sits on 0 dB (it sits at +0.2)");
  }));
