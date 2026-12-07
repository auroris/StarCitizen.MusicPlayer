// Just enough DOM for the views to build, patch and be poked at in tests:
// elements, fragments, simple selectors (tag, #id, .class, [attr], [attr="v"],
// :checked, :has(...), descendant and comma lists), listeners, focus and
// dialogs. No layout: getBoundingClientRect is all zeros.
let doc = null;

// ── Selectors ──

// Splits on `sep` outside brackets, parentheses and quotes.
function splitTop(text, sep) {
  const out = [];
  let depth = 0,
    quote = "",
    cur = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") {
        cur += ch + text[++i];
        continue;
      }
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    else if (depth === 0 && (sep === " " ? /\s/.test(ch) : ch === sep)) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const unescape = (s) => s.replace(/\\(.)/g, "$1");

// One compound selector, e.g. input.var-row[value="x"]:checked.
function parseCompound(text) {
  const parts = [];
  let rest = text;
  const tag = /^([a-zA-Z][\w-]*|\*)/.exec(rest);
  if (tag) {
    if (tag[1] !== "*") parts.push({ tag: tag[1].toUpperCase() });
    rest = rest.slice(tag[0].length);
  }
  while (rest) {
    let m;
    if ((m = /^#((?:\\.|[\w-])+)/.exec(rest))) parts.push({ id: unescape(m[1]) });
    else if ((m = /^\.((?:\\.|[\w-])+)/.exec(rest))) parts.push({ cls: unescape(m[1]) });
    else if ((m = /^\[\s*([\w-]+)\s*(?:=\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([\w-]+)))?\s*\]/.exec(rest)))
      parts.push({ attr: m[1], value: m[2] ?? m[3] ?? m[4] ?? null });
    else if ((m = /^:checked/.exec(rest))) parts.push({ checked: true });
    else if ((m = /^:has\(/.exec(rest))) {
      let depth = 1,
        i = m[0].length;
      for (; i < rest.length && depth; i++) {
        if (rest[i] === "(") depth++;
        else if (rest[i] === ")") depth--;
      }
      parts.push({ has: rest.slice(m[0].length, i - 1) });
      m = [rest.slice(0, i)];
    } else throw new Error("fake-dom: unsupported selector " + JSON.stringify(text));
    rest = rest.slice(m[0].length);
  }
  return parts;
}

const BOOLEAN_PROPS = new Set(["hidden", "checked", "open", "disabled", "selected"]);

function attrOf(node, name) {
  if (Object.hasOwn(node.attrs ?? {}, name)) return node.attrs[name];
  if (BOOLEAN_PROPS.has(name)) return node[name] ? "" : null;
  if (name.startsWith("data-")) {
    const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    return node.dataset?.[key] ?? null;
  }
  const v = node[name];
  return typeof v === "string" || typeof v === "number" ? String(v) : null;
}

function matchesCompound(node, parts) {
  if (!(node instanceof FakeNode) || node.isFragment) return false;
  return parts.every((p) => {
    if (p.tag) return node.tagName === p.tag;
    if (p.id != null) return attrOf(node, "id") === p.id;
    if (p.cls != null) return node.classList.contains(p.cls);
    if (p.attr) {
      const v = attrOf(node, p.attr);
      return p.value == null ? v != null : v === unescape(p.value);
    }
    if (p.checked) return !!node.checked;
    if (p.has != null) return node.querySelector(p.has) != null;
    return false;
  });
}

function matchesComplex(node, chain) {
  if (!matchesCompound(node, chain.at(-1))) return false;
  let i = chain.length - 2;
  for (let up = node.parentNode; up && i >= 0; up = up.parentNode)
    if (matchesCompound(up, chain[i])) i--;
  return i < 0;
}

export function matches(node, selector) {
  return splitTop(selector, ",").some((one) =>
    matchesComplex(node, splitTop(one, " ").map(parseCompound)),
  );
}

// ── Nodes ──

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
  // Checking a radio unchecks the others of its name under the same root.
  get checked() {
    return !!this._checked;
  }
  set checked(on) {
    this._checked = !!on;
    if (!on || this.tagName !== "INPUT" || this.type !== "radio" || !this.name) return;
    let root = this;
    while (root.parentNode) root = root.parentNode;
    for (const other of root.findAll((n) => n.type === "radio" && n.name === this.name))
      if (other !== this) other._checked = false;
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
      add: (...cs) => cs.forEach((c) => set(c, true)),
      remove: (...cs) => cs.forEach((c) => set(c, false)),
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
  get childNodes() {
    return this.children;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get lastChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  get isConnected() {
    return true;
  }
  // Null while it or an ancestor is hidden, as for an element not rendered.
  get offsetParent() {
    return this.closest("[hidden]") ? null : (this.parentNode ?? doc?.body ?? null);
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  hasAttribute(name) {
    return Object.hasOwn(this.attrs, name);
  }
  removeAttribute(name) {
    delete this.attrs[name];
  }
  addEventListener(type, fn, options) {
    (this.listeners[type] ??= []).push({ fn, once: !!options?.once });
  }
  removeEventListener(type, fn) {
    const list = this.listeners[type];
    const i = list?.findIndex((l) => l.fn === fn) ?? -1;
    if (i >= 0) list.splice(i, 1);
  }
  // Calls the listeners for `type` (not the on<type> property). Missing
  // target, preventDefault and stopPropagation are filled in on the event.
  dispatch(type, event = {}) {
    if (event && typeof event === "object") {
      if (!("target" in event)) event.target = this;
      event.preventDefault ??= () => {
        event.defaultPrevented = true;
      };
      event.stopPropagation ??= () => {};
    }
    for (const l of [...(this.listeners[type] ?? [])]) {
      if (l.once) this.removeEventListener(type, l.fn);
      l.fn(event);
    }
    return event;
  }
  insertBefore(node, ref) {
    if (node.isFragment) {
      for (const child of [...node.children]) this.insertBefore(child, ref);
      return node;
    }
    node.remove();
    const i = ref ? this.children.indexOf(ref) : -1;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
    node.parentNode = this;
    return node;
  }
  append(...nodes) {
    for (const n of nodes) this.insertBefore(n, null);
  }
  prepend(...nodes) {
    const first = this.children[0] ?? null;
    for (const n of nodes) this.insertBefore(n, first);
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
  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  add(option) {
    this.appendChild(option);
  }
  matches(selector) {
    return matches(this, selector);
  }
  closest(selector) {
    for (let n = this; n; n = n.parentNode) if (matches(n, selector)) return n;
    return null;
  }
  querySelector(selector) {
    return this.find((n) => matches(n, selector));
  }
  querySelectorAll(selector) {
    return this.findAll((n) => matches(n, selector));
  }
  find(test) {
    for (const c of this.children) {
      if (test(c)) return c;
      const hit = c.find(test);
      if (hit) return hit;
    }
    return null;
  }
  findAll(test, out = []) {
    for (const c of this.children) {
      if (test(c)) out.push(c);
      c.findAll(test, out);
    }
    return out;
  }
  focus() {
    if (doc) doc.activeElement = this;
  }
  blur() {
    if (doc?.activeElement === this) doc.activeElement = doc.body;
  }
  click() {
    return this.onclick?.({ target: this, preventDefault() {}, stopPropagation() {} });
  }
  checkVisibility() {
    return !this.closest("[hidden]");
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }
  scrollIntoView() {}
  select() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  setCustomValidity(message) {
    this.validationMessage = String(message);
  }
  reportValidity() {
    return !this.validationMessage;
  }
}

class FakeFragment extends FakeNode {
  constructor() {
    super("#document-fragment");
    this.isFragment = true;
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

// showModal()/close() set `open`; close() fires "close" (listeners and onclose).
class FakeDialog extends FakeNode {
  constructor() {
    super("dialog");
    this.open = false;
  }
  show() {
    this.open = true;
  }
  showModal() {
    this.open = true;
  }
  close(returnValue) {
    if (!this.open) return;
    this.open = false;
    if (returnValue !== undefined) this.returnValue = returnValue;
    const event = { type: "close", target: this };
    this.onclose?.(event);
    this.dispatch("close", event);
  }
}

function createDocument() {
  const document = new FakeNode("#document");
  const html = new FakeNode("html");
  const body = new FakeNode("body");
  html.append(body);
  document.append(html);
  Object.assign(document, {
    documentElement: html,
    body,
    activeElement: body,
    createElement: (tag) =>
      tag === "select"
        ? new FakeSelect(tag)
        : tag === "dialog"
          ? new FakeDialog()
          : new FakeNode(tag),
    createDocumentFragment: () => new FakeFragment(),
    getElementById: (id) => body.find((n) => attrOf(n, "id") === id),
  });
  // The document is no element: closest/matches never hit it.
  document.closest = () => null;
  return document;
}

const escapeCss = (value) => String(value).replace(/[^\w-]/g, (ch) => "\\" + ch);

// Installs a fresh fake document (plus Option, CSS.escape, innerWidth and
// innerHeight) while fn runs. When fn returns a promise, the globals are
// restored once it settles.
export function withFakeDom(fn) {
  const keys = ["document", "Option", "CSS", "innerWidth", "innerHeight"];
  const saved = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const savedDoc = doc;
  doc = createDocument();
  globalThis.document = doc;
  globalThis.Option = class extends FakeNode {
    constructor(text = "", value = text) {
      super("option");
      this.textContent = text;
      this.value = String(value);
    }
  };
  globalThis.CSS = { ...(saved.CSS ?? {}), escape: escapeCss };
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 768;
  const restore = () => {
    for (const k of keys) {
      if (saved[k] === undefined) delete globalThis[k];
      else globalThis[k] = saved[k];
    }
    doc = savedDoc;
  };
  let result;
  try {
    result = fn();
  } catch (err) {
    restore();
    throw err;
  }
  if (result && typeof result.then === "function")
    return Promise.resolve(result).finally(restore);
  restore();
  return result;
}
