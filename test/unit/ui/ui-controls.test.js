import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { seekBar } from "../../../src/ui/primitives/seek-bar.ts";
import { segmented } from "../../../src/ui/primitives/choices.ts";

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
