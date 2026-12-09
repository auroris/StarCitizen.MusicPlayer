import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";

const tree = () => {
  const root = document.createElement("div");
  root.id = "root";
  const list = document.createElement("ul");
  list.className = "list main";
  const item = document.createElement("li");
  item.setAttribute("role", "radio");
  item.dataset.versionId = "v1";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = "pick";
  input.value = "a b";
  const button = document.createElement("button");
  button.className = "go";
  item.append(input, button);
  list.append(item);
  root.append(list);
  document.body.append(root);
  return { root, list, item, input, button };
};

test("selectors: tag, id, class, attributes, :checked, :has, descendants and lists", () =>
  withFakeDom(() => {
    const { root, list, item, input, button } = tree();
    assert.equal(document.querySelector("#root"), root);
    assert.equal(root.querySelector("ul.list.main"), list);
    assert.equal(root.querySelector('[role="radio"]'), item);
    assert.equal(root.querySelector("[data-version-id=v1]"), item);
    assert.equal(root.querySelector(`input[value="${CSS.escape("a b")}"]`), input);
    assert.equal(root.querySelector("input:checked"), null);
    input.checked = true;
    assert.equal(document.querySelector("#root input:checked"), input);
    assert.equal(root.querySelector("li:has(:checked)"), item);
    assert.deepEqual(root.querySelectorAll("button, input"), [input, button]);
  }));

test("selectors reject what the fake cannot match", () =>
  withFakeDom(() => {
    const { root } = tree();
    assert.throws(() => root.querySelector("li:first-child"), /unsupported selector/);
    assert.throws(() => root.querySelector("#root > li"), /unsupported selector/);
  }));

test("closest, contains, hidden ancestors and visibility", () =>
  withFakeDom(() => {
    const { root, list, item, button } = tree();
    assert.equal(button.closest("button"), button);
    assert.equal(button.closest(".list"), list);
    assert.equal(button.closest("dialog"), null);
    assert.equal(root.contains(button), true);
    assert.equal(button.contains(root), false);
    assert.ok(button.offsetParent);
    assert.equal(button.checkVisibility(), true);
    list.hidden = true;
    assert.equal(button.closest("[hidden]"), list);
    assert.equal(button.offsetParent, null);
    assert.equal(item.checkVisibility(), false);
  }));

test("fragments move their children; firstElementChild and prepend", () =>
  withFakeDom(() => {
    const frag = document.createDocumentFragment();
    const a = document.createElement("a");
    const b = document.createElement("b");
    frag.append(a, b);
    const box = document.createElement("div");
    box.append(frag);
    assert.deepEqual(box.children, [a, b]);
    assert.equal(frag.children.length, 0);
    assert.equal(a.parentNode, box);
    const c = document.createElement("i");
    box.prepend(c);
    assert.equal(box.firstElementChild, c);
    box.replaceChildren();
    assert.equal(box.firstElementChild, null);
  }));

test("listeners: once, removeEventListener, document dispatch and defaults", () =>
  withFakeDom(() => {
    const seen = [];
    const fn = (e) => seen.push(e.type ?? e.target.tagName);
    document.addEventListener("keydown", fn);
    const ev = document.dispatch("keydown", { key: "a" });
    assert.equal(ev.target, document, "target defaults to the node");
    ev.preventDefault();
    assert.equal(ev.defaultPrevented, true);
    document.removeEventListener("keydown", fn);
    document.dispatch("keydown", {});
    assert.equal(seen.length, 1);

    const node = document.createElement("div");
    node.addEventListener("pointerup", fn, { once: true });
    node.dispatch("pointerup", { type: "pointerup" });
    node.dispatch("pointerup", { type: "pointerup" });
    assert.equal(seen.length, 2);
  }));

test("radios, focus and dialogs", () =>
  withFakeDom(() => {
    const { root, input } = tree();
    const other = document.createElement("input");
    other.type = "radio";
    other.name = "pick";
    root.append(other);
    input.checked = true;
    other.checked = true;
    assert.equal(input.checked, false, "one radio per name is checked");

    assert.equal(document.activeElement, document.body);
    input.focus();
    assert.equal(document.activeElement, input);
    input.blur();
    assert.equal(document.activeElement, document.body);

    const dialog = document.createElement("dialog");
    const closed = [];
    dialog.addEventListener("close", () => closed.push("listener"));
    dialog.onclose = () => closed.push("onclose");
    dialog.showModal();
    assert.equal(dialog.open, true);
    document.body.append(dialog);
    assert.equal(document.querySelector("dialog[open]"), dialog);
    dialog.close();
    assert.equal(dialog.open, false);
    assert.deepEqual(closed, ["onclose", "listener"]);
    dialog.close();
    assert.equal(closed.length, 2, "closing a closed dialog fires nothing");
  }));

test("withFakeDom waits for an async callback before restoring the globals", async () => {
  assert.equal(globalThis.document, undefined);
  let during;
  const result = withFakeDom(async () => {
    await new Promise((resolve) => setTimeout(resolve));
    during = globalThis.document;
    return 7;
  });
  assert.ok(globalThis.document, "still installed while the callback runs");
  assert.equal(await result, 7);
  assert.ok(during);
  assert.equal(globalThis.document, undefined);
  assert.equal(globalThis.CSS, undefined);
  assert.equal(withFakeDom(() => 3), 3, "synchronous callbacks stay synchronous");
  assert.equal(globalThis.document, undefined);
  assert.throws(() => withFakeDom(() => { throw new Error("boom"); }), /boom/);
  assert.equal(globalThis.document, undefined, "restored after a throw");
});

test("events capture from the window down, bubble back up, and stop where told", () =>
  withFakeDom(() => {
    const { root, item, button } = tree();
    const win = document.defaultView;
    const seen = [];
    const spy = (name) => (e) => seen.push([name, e.eventPhase, e.currentTarget === e.target]);
    win.addEventListener("keydown", spy("window capture"), true);
    win.addEventListener("keydown", spy("window"));
    document.addEventListener("keydown", spy("document"));
    root.addEventListener("keydown", spy("root capture"), { capture: true });
    item.addEventListener("keydown", spy("item"));
    button.addEventListener("keydown", spy("button"));
    button.onkeydown = spy("onkeydown");
    const ev = button.dispatch("keydown", { key: "a" });
    assert.equal(ev.target, button);
    assert.equal(ev.type, "keydown");
    assert.deepEqual(seen.map((s) => s[0]), ["window capture", "root capture", "onkeydown", "button", "item", "document", "window"]);
    assert.deepEqual(seen.map((s) => s[1]), [1, 1, 2, 2, 3, 3, 3]);
    assert.equal(ev.currentTarget, null, "only set while it is dispatched");

    seen.length = 0;
    item.addEventListener("keydown", (e) => e.stopPropagation());
    button.dispatch("keydown", { key: "b" });
    assert.deepEqual(seen.map((s) => s[0]), ["window capture", "root capture", "onkeydown", "button", "item"], "stopped at the item");

    seen.length = 0;
    button.dispatch("focus", {});
    button.dispatch("keydown", { key: "c", bubbles: false });
    assert.deepEqual(seen.map((s) => s[0]), ["window capture", "root capture", "onkeydown", "button"], "focus and bubbles: false stay put");

    seen.length = 0;
    const detached = document.createElement("div");
    detached.append(button);
    button.dispatch("keydown", { key: "d" });
    assert.deepEqual(seen.map((s) => s[0]), ["onkeydown", "button"], "out of the document, no document or window");
  }));

test("listeners: stopImmediatePropagation, abort signals, one registration per phase", () =>
  withFakeDom(() => {
    const node = document.createElement("div");
    document.body.append(node);
    const seen = [];
    const fn = () => seen.push("fn");
    node.addEventListener("click", fn);
    node.addEventListener("click", fn);
    node.addEventListener("click", fn, true);
    node.click();
    assert.deepEqual(seen, ["fn", "fn"], "once for capture, once for bubble");
    node.removeEventListener("click", fn, true);
    node.removeEventListener("click", fn);

    seen.length = 0;
    const abort = new AbortController();
    node.addEventListener("click", () => seen.push("signal"), { signal: abort.signal });
    node.addEventListener("click", (e) => (seen.push("first"), e.stopImmediatePropagation()));
    node.addEventListener("click", () => seen.push("never"));
    document.addEventListener("click", () => seen.push("document"));
    node.click();
    abort.abort();
    node.click();
    assert.deepEqual(seen, ["signal", "first", "first"]);
  }));

test("click() bubbles, returns what onclick returned and skips disabled controls", () =>
  withFakeDom(async () => {
    const { item, button } = tree();
    const seen = [];
    item.addEventListener("click", (e) => seen.push(e.target));
    button.onclick = async () => "done";
    assert.equal(await button.click(), "done");
    assert.deepEqual(seen, [button]);
    button.disabled = true;
    assert.equal(button.click(), undefined);
    assert.equal(seen.length, 1);
  }));

test("focus: only what can take it, and never inside inert, hidden or closed parts", () =>
  withFakeDom(() => {
    const { root, list, item, input, button } = tree();
    const focuses = (node) => (document.body.focus(), node.focus(), document.activeElement === node);
    assert.equal(focuses(button), true);
    assert.equal(focuses(input), true);
    assert.equal(focuses(item), false, "an li without tabindex");
    item.tabIndex = 0;
    assert.equal(item.getAttribute("tabindex"), "0");
    assert.equal(root.querySelector("[tabindex]"), item, "tabIndex reflects to the attribute");
    assert.equal(focuses(item), true);
    assert.equal(button.tabIndex, 0);
    assert.equal(list.tabIndex, -1);

    button.disabled = true;
    assert.equal(focuses(button), false, "disabled");
    button.disabled = false;
    root.inert = true;
    assert.equal(document.querySelector("[inert]"), root);
    assert.equal(focuses(button), false, "inside an inert element");
    root.inert = false;
    list.hidden = true;
    assert.equal(focuses(button), false, "inside a hidden element");
    list.hidden = false;
    const dialog = document.createElement("dialog");
    const inDialog = document.createElement("button");
    dialog.append(inDialog);
    document.body.append(dialog);
    assert.equal(focuses(inDialog), false, "in a closed dialog");
    dialog.showModal();
    assert.equal(focuses(inDialog), true);
    const loose = document.createElement("button");
    assert.equal(focuses(loose), false, "out of the document");
    assert.equal(loose.isConnected, false);
    assert.equal(loose.offsetParent, null);
  }));

test("focus: events in order, and focus lost to <body> when what had it goes or is made inert", () =>
  withFakeDom(() => {
    const { root, list, input, button } = tree();
    const seen = [];
    for (const type of ["focus", "blur", "focusin", "focusout"])
      root.addEventListener(type, (e) => seen.push(type + ":" + e.target.tagName + ":" + document.activeElement.tagName), true);
    input.focus();
    button.focus();
    assert.deepEqual(seen, [
      "focus:INPUT:INPUT", "focusin:INPUT:INPUT",
      "blur:INPUT:BODY", "focusout:INPUT:BODY", "focus:BUTTON:BUTTON", "focusin:BUTTON:BUTTON",
    ]);

    seen.length = 0;
    const blurred = [];
    button.addEventListener("blur", () => blurred.push(button.isConnected));
    list.replaceChildren();
    assert.equal(document.activeElement, document.body, "a removed subtree takes focus with it");
    assert.deepEqual(blurred, [false], "blur fires once it is out");

    const again = document.createElement("button");
    root.append(again);
    again.focus();
    again.remove();
    assert.equal(document.activeElement, document.body);
    root.append(again);
    again.focus();
    root.inert = true;
    assert.equal(document.activeElement, document.body, "made inert: no longer focused");
    root.inert = false;

    // A test may still set activeElement directly, as before.
    document.activeElement = again;
    assert.equal(document.activeElement, again);
  }));

test("range inputs clamp to min and max and step from min", () =>
  withFakeDom(() => {
    const range = (attrs, value) => {
      const input = document.createElement("input");
      input.type = "range";
      Object.assign(input, attrs);
      if (value !== undefined) input.value = value;
      return input;
    };
    assert.equal(range({}).value, "50", "the midpoint of 0..100 by default");
    assert.equal(range({}, "150").value, "100");
    assert.equal(range({}, "abc").value, "50");
    assert.equal(range({}, "2.4").value, "2");
    assert.equal(range({}, "2.5").value, "3", "a tie steps up");
    assert.equal(range({ min: -96, max: 12, step: 0.5 }, "0.3").value, "0.5");
    assert.equal(range({ min: -96, max: 12, step: 0.5 }, "-200").value, "-96");
    assert.equal(range({ min: -100.25, max: 12, step: 0.5 }, "0").value, "0.25", "steps count from min");
    assert.equal(range({ min: -100.25, max: 12, step: 0.5 }, "50").value, "11.75", "max only on a step");
    assert.equal(range({ min: 0, max: 1, step: "any" }, "0.123").value, "0.123");
    assert.equal(range({ min: 0, max: 1, step: 0.1 }, "0.7").value, "0.7", "no binary noise");
    const later = range({ min: 0, max: 10 }, "8");
    later.max = 5;
    assert.equal(later.value, "5", "changing max moves the value");
    assert.equal(later.valueAsNumber, 5);
    assert.equal(later.min, "0", "min and max are strings");
    const text = document.createElement("input");
    text.value = 7;
    assert.equal(text.value, "7");
  }));
