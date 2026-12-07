// Just enough DOM for createLiveView to build and patch its nodes.
class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.listeners = {};
    this.className = "";
    this.ownText = "";
    this.value = "";
  }
  get valueAsNumber() {
    return Number(this.value);
  }
  get classList() {
    const node = this;
    const list = () => node.className.split(/\s+/).filter(Boolean);
    const set = (c, on) => {
      const rest = list().filter((x) => x !== c);
      node.className = (on ? [...rest, c] : rest).join(" ");
    };
    return {
      contains: (c) => list().includes(c),
      add: (c) => set(c, true),
      remove: (c) => set(c, false),
      toggle: (c, on = !list().includes(c)) => (set(c, on), on),
    };
  }
  get textContent() {
    return this.ownText + this.children.map((c) => c.textContent).join("");
  }
  set textContent(text) {
    this.ownText = String(text);
    for (const c of this.children) c.parentNode = null;
    this.children = [];
  }
  get lastChild() {
    return this.children.at(-1) ?? null;
  }
  get isConnected() {
    return true;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] ?? []) fn(event);
  }
  insertBefore(node, ref) {
    node.remove();
    const i = ref ? this.children.indexOf(ref) : -1;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
    node.parentNode = this;
    return node;
  }
  append(...nodes) {
    for (const n of nodes) this.insertBefore(n, null);
  }
  appendChild(node) {
    return this.insertBefore(node, null);
  }
  replaceChildren(...nodes) {
    this.textContent = "";
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  add(option) {
    this.appendChild(option);
  }
  closest() {
    return null;
  }
  find(test) {
    for (const c of this.children) {
      if (test(c)) return c;
      const hit = c.find(test);
      if (hit) return hit;
    }
    return null;
  }
}

// Like a real <select>, a value no option carries leaves nothing selected,
// and so does removing the selected option.
class FakeSelect extends FakeNode {
  get value() {
    return this.children.some((o) => o.value === this.picked) ? this.picked : "";
  }
  set value(v) {
    this.picked = this.children.some((o) => o.value === String(v)) ? String(v) : "";
  }
}

export function withFakeDom(fn) {
  const saved = { document: globalThis.document, Option: globalThis.Option };
  globalThis.document = {
    createElement: (tag) => (tag === "select" ? new FakeSelect(tag) : new FakeNode(tag)),
    addEventListener() {},
    querySelector: () => null,
    activeElement: null,
  };
  globalThis.Option = class extends FakeNode {
    constructor(text, value) {
      super("option");
      this.textContent = text;
      this.value = value;
    }
  };
  try {
    return fn();
  } finally {
    Object.assign(globalThis, saved);
  }
}
