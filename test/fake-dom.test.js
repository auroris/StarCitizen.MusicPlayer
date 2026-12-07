import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "./helpers/fake-dom.js";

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
