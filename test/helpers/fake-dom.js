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

// Form controls that `disabled` takes out of focus and clicks.
const DISABLEABLE = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "OPTGROUP", "OPTION", "FIELDSET"]);

const BOOLEAN_PROPS = new Set(["hidden", "checked", "open", "disabled", "selected", "inert"]);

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

// ── Events ──

// Event types that bubble when the test does not say (event.bubbles).
const BUBBLES = new Set([
  "keydown", "keyup", "keypress", "beforeinput", "input", "change", "submit",
  "click", "dblclick", "contextmenu", "auxclick", "wheel",
  "mousedown", "mouseup", "mousemove", "mouseover", "mouseout",
  "pointerdown", "pointerup", "pointermove", "pointercancel", "pointerover", "pointerout",
  "gotpointercapture", "lostpointercapture", "focusin", "focusout",
  "dragstart", "drag", "dragenter", "dragover", "dragleave", "drop", "dragend",
  "copy", "cut", "paste", "selectionchange",
]);

const captures = (options) => (typeof options === "boolean" ? options : !!options?.capture);

// Listeners as addEventListener keeps them: once, capture and signal, and the
// same function and phase added twice counts once. The window is one of these.
class FakeEventTarget {
  constructor() {
    this.listeners = {};
  }
  addEventListener(type, fn, options) {
    if (!fn || options?.signal?.aborted) return;
    const capture = captures(options);
    const list = (this.listeners[type] ??= []);
    if (list.some((l) => l.fn === fn && l.capture === capture)) return;
    list.push({ fn, capture, once: !!options?.once });
    options?.signal?.addEventListener?.("abort", () => this.removeEventListener(type, fn, options), { once: true });
  }
  removeEventListener(type, fn, options) {
    const list = this.listeners[type];
    const i = list?.findIndex((l) => l.fn === fn && l.capture === captures(options)) ?? -1;
    if (i >= 0) list.splice(i, 1);
  }
  // Runs the listeners of one phase: "capture", "bubble", or "target" (all,
  // capture ones first, as Chromium does). Returns what on<type> returned.
  invoke(type, event, phase, state) {
    let result;
    const handler = this["on" + type];
    if (phase !== "capture" && typeof handler === "function") {
      result = handler.call(this, event);
      if (state.immediate) return result;
    }
    const all = [...(this.listeners[type] ?? [])];
    const order =
      phase === "target"
        ? [...all.filter((l) => l.capture), ...all.filter((l) => !l.capture)]
        : all.filter((l) => l.capture === (phase === "capture"));
    for (const l of order) {
      if (!this.listeners[type]?.includes(l)) continue; // removed meanwhile
      if (l.once) this.removeEventListener(type, l.fn, l);
      l.fn.call(this, event);
      if (state.immediate) break;
    }
    return result;
  }
  // Dispatches a plain object as an event: capture from the window down,
  // then the target (its on<type> property too), then, if it bubbles, back up
  // to the window. A node out of the document has only its own ancestors.
  // Fills in what the test leaves out (type, target, preventDefault,
  // stopPropagation, stopImmediatePropagation); currentTarget and eventPhase
  // follow the dispatch. The stop flags last for this dispatch only.
  dispatch(type, event = {}) {
    return this.dispatchWithResult(type, event).event;
  }
  dispatchWithResult(type, event = {}) {
    if (!event || typeof event !== "object") {
      return { event, result: this.invoke(type, event, "target", {}) };
    }
    event.type ??= type;
    if (!("target" in event)) event.target = this;
    event.preventDefault ??= () => {
      event.defaultPrevented = true;
    };
    const ownStop = event.stopPropagation;
    const ownImmediate = event.stopImmediatePropagation;
    const state = { stopped: false, immediate: false };
    event.stopPropagation = function () {
      state.stopped = true;
      ownStop?.call(this);
    };
    event.stopImmediatePropagation = function () {
      state.stopped = state.immediate = true;
      ownImmediate?.call(this);
    };
    const path = [];
    for (let n = this; n; n = n.parentNode ?? null) path.push(n);
    if (doc && path.at(-1) === doc && doc.defaultView) path.push(doc.defaultView);
    const bubbles = typeof event.bubbles === "boolean" ? event.bubbles : BUBBLES.has(type);
    let result;
    const at = (node, phase, eventPhase) => {
      event.currentTarget = node;
      event.eventPhase = eventPhase;
      const r = node.invoke(type, event, phase, state);
      if (node === this) result = r;
    };
    for (let i = path.length - 1; i > 0 && !state.stopped; i--) at(path[i], "capture", 1);
    if (!state.stopped) at(this, "target", 2);
    if (bubbles) for (let i = 1; i < path.length && !state.stopped; i++) at(path[i], "bubble", 3);
    event.currentTarget = null;
    event.eventPhase = 0;
    event.stopPropagation = ownStop ?? (() => {});
    event.stopImmediatePropagation = ownImmediate ?? (() => {});
    return { event, result };
  }
}

// ── Rendering and focus ──

// Rendered: in the document, with no hidden ancestor and no closed <dialog>
// around it (both display: none). Styles are not modelled, so CSS that hides
// an element goes unnoticed.
function rendered(node) {
  if (!node.isConnected) return false;
  for (let n = node; n && n !== doc; n = n.parentNode) {
    if (attrOf(n, "hidden") != null) return false;
    if (n.tagName === "DIALOG" && !n.open) return false;
  }
  return true;
}

function nativelyFocusable(node) {
  switch (node.tagName) {
    case "BUTTON": case "SELECT": case "TEXTAREA": case "IFRAME": case "SUMMARY":
      return true;
    case "INPUT":
      return node.type !== "hidden";
    case "A":
      return attrOf(node, "href") != null;
    default:
      return false;
  }
}

// What focus() accepts: a rendered element, not inside an inert one, not a
// disabled control, and focusable by nature, by a tabindex (attribute or
// tabIndex) or by being editable. <body> always is. A modal dialog does not
// make the rest of the page inert here.
function focusable(node) {
  if (!(node instanceof FakeNode) || !doc) return false;
  if (node === doc.body) return true;
  if (!rendered(node) || node.closest("[inert]")) return false;
  if (DISABLEABLE.has(node.tagName) && attrOf(node, "disabled") != null) return false;
  return (
    nativelyFocusable(node) ||
    node.hasAttribute("tabindex") ||
    node.isContentEditable === true ||
    (node.getAttribute("contenteditable") ?? "false") !== "false"
  );
}

// Moves focus as the browser does: blur and focusout on the element left
// (activeElement is already <body> while they run), then focus and focusin.
function moveFocus(next) {
  const prev = doc.activeElement;
  if (prev === next) return;
  doc.focused = doc.body;
  if (prev instanceof FakeNode && prev !== doc.body) {
    prev.dispatch("blur", { relatedTarget: next === doc.body ? null : next });
    prev.dispatch("focusout", { relatedTarget: next === doc.body ? null : next });
  }
  if (next === doc.body) return;
  doc.focused = next;
  next.dispatch("focus", { relatedTarget: prev === doc.body ? null : prev });
  next.dispatch("focusin", { relatedTarget: prev === doc.body ? null : prev });
}

// After `node` leaves the document: focus inside it falls back to <body>,
// with blur and focusout fired on the element that had it (as Chromium does,
// synchronously; they run once the node is out).
function lostFocus(node) {
  const active = doc?.focused;
  if (!(active instanceof FakeNode) || active === doc.body || !node.contains(active)) return;
  doc.focused = doc.body;
  active.dispatch("blur", { relatedTarget: null });
  active.dispatch("focusout", { relatedTarget: null });
}

// ── Range inputs ──

// A valid floating-point number as HTML defines it (no spaces, no "+").
const FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const parseFloatAttr = (text, fallback) => (FLOAT.test(text ?? "") ? Number(text) : fallback);
const decimals = (text) => {
  const m = /\.(\d+)/.exec(String(text ?? ""));
  return m ? m[1].length : 0;
};

// The value a range input holds, as browsers sanitize it: min defaults to 0,
// max to 100 (never below min), step to 1 ("any": no stepping). An invalid
// value becomes the midpoint. Steps count from min: the value is
// min + n·step for the nearest n (a tie goes up), clamped into [min, max],
// and max itself is reachable only when it falls on a step. Rounded to the
// decimals of min and step, standing in for the browsers' decimal arithmetic.
function sanitizeRange(input, raw) {
  const min = parseFloatAttr(input.min, 0);
  const max = Math.max(min, parseFloatAttr(input.max, 100));
  const any = String(input.step).toLowerCase() === "any";
  const stepped = parseFloatAttr(input.step, 1);
  const step = stepped > 0 ? stepped : 1;
  let v = parseFloatAttr(raw, NaN);
  if (Number.isNaN(v)) v = min + (max - min) / 2;
  v = Math.min(max, Math.max(min, v));
  if (!any) {
    const digits = Math.min(15, Math.max(decimals(input.min), decimals(stepped > 0 ? input.step : "1")));
    const at = (n) => Number((min + n * step).toFixed(digits));
    v = at(Math.floor((v - min) / step + 0.5));
    if (v > max) v = at(Math.floor((max - min) / step));
  }
  return String(v);
}

const isRange = (node) => node.tagName === "INPUT" && node.type === "range";

// ── Nodes ──

class FakeNode extends FakeEventTarget {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.className = "";
    this.ownText = "";
    this.value = "";
  }
  // An input's (or textarea's) value is a string; a range input's is
  // sanitized on every read, so changing min, max or step moves it too.
  get value() {
    return isRange(this) ? sanitizeRange(this, this._value) : this._value;
  }
  set value(v) {
    const text = ["INPUT", "TEXTAREA"].includes(this.tagName) ? (v == null ? "" : String(v)) : v;
    this._value = isRange(this) ? sanitizeRange(this, text) : text;
  }
  get valueAsNumber() {
    return Number(this.value);
  }
  // On an <input> these reflect their attributes, as strings; elsewhere
  // (<meter>, <progress>) they are plain values.
  get min() {
    return this.tagName === "INPUT" ? (this.attrs.min ?? "") : this._min;
  }
  set min(v) {
    if (this.tagName === "INPUT") this.attrs.min = String(v);
    else this._min = v;
  }
  get max() {
    return this.tagName === "INPUT" ? (this.attrs.max ?? "") : this._max;
  }
  set max(v) {
    if (this.tagName === "INPUT") this.attrs.max = String(v);
    else this._max = v;
  }
  get step() {
    return this.tagName === "INPUT" ? (this.attrs.step ?? "") : this._step;
  }
  set step(v) {
    if (this.tagName === "INPUT") this.attrs.step = String(v);
    else this._step = v;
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
    const gone = this.isConnected ? this.children : [];
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const c of gone) lostFocus(c);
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
  // In the fake document (whose root is the document node itself).
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return !!doc && n === doc;
  }
  get ownerDocument() {
    return doc;
  }
  // Null when not rendered (out of the document, hidden, in a closed dialog).
  // Otherwise the parent: there is no layout, so no positioned ancestor.
  get offsetParent() {
    return rendered(this) && this !== doc?.body ? this.parentNode : null;
  }
  // Reflects the tabindex attribute; without one, 0 for what is focusable
  // by nature and -1 for the rest.
  get tabIndex() {
    const n = Number.parseInt(this.attrs.tabindex, 10);
    return Number.isNaN(n) ? (nativelyFocusable(this) ? 0 : -1) : n;
  }
  set tabIndex(v) {
    this.attrs.tabindex = String(Math.trunc(Number(v)) || 0);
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
    const wasConnected = this.isConnected;
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
    if (wasConnected) lostFocus(this);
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
  // Ignored unless focusable (see focusable()). <body>.focus() stands for
  // "drop focus": a real <body> without tabindex would ignore it.
  focus() {
    if (focusable(this)) moveFocus(this);
  }
  blur() {
    if (doc?.activeElement === this && this !== doc.body) moveFocus(doc.body);
  }
  // A bubbling click through the listeners; returns what onclick returned,
  // so a test can await an async handler. A disabled control ignores it.
  click() {
    if (DISABLEABLE.has(this.tagName) && this.disabled) return undefined;
    return this.dispatchWithResult("click", { button: 0 }).result;
  }
  checkVisibility() {
    return rendered(this);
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
    this.dispatch("close", { type: "close", target: this });
  }
}

function createDocument() {
  const document = new FakeNode("#document");
  // The window only takes listeners: events from nodes in the document reach
  // it last (first, for capture). It is document.defaultView; withFakeDom does
  // not install it as globalThis.window.
  document.defaultView = new FakeEventTarget();
  const html = new FakeNode("html");
  const body = new FakeNode("body");
  html.append(body);
  document.append(html);
  // activeElement is <body> once the element that had focus is no longer
  // focusable (hidden, made inert or disabled since: no events then). A test
  // may still assign it directly.
  document.focused = body;
  Object.defineProperty(document, "activeElement", {
    get() {
      const f = this.focused;
      return f instanceof FakeNode && f !== body && !focusable(f) ? body : f;
    },
    set(node) {
      this.focused = node;
    },
  });
  Object.assign(document, {
    documentElement: html,
    body,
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
