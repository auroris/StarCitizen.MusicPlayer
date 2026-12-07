import { el, button } from "../ui.js";

let nextGroup = 0;

// Single selection uses one option ID. Multiple selection uses an array of IDs.
export function segmented(label, options, pick, { multiple = false } = {}) {
  if (options.length < 2) throw new RangeError("Segmented controls require at least two options");
  const group = el("div", "", "seg-group segmented");
  group.setAttribute("role", multiple ? "group" : "radiogroup");
  group.setAttribute("aria-label", label);
  const name = `segmented-${++nextGroup}`;
  const inputs = options.map(([id, text, hint]) => {
    const segment = el("label", "", "seg-btn");
    if (hint) segment.title = hint;
    const input = el("input");
    input.type = multiple ? "checkbox" : "radio";
    input.name = name;
    input.value = id;
    input.onchange = () => pick(multiple
      ? inputs.filter(entry => entry.input.checked).map(entry => entry.id)
      : id);
    segment.append(input, el("span", text));
    group.append(segment);
    return { id, input };
  });
  group.set = value => {
    for (const { id, input } of inputs) {
      const checked = multiple ? value.includes(id) : value === id;
      if (input.checked !== checked) input.checked = checked;
    }
  };
  return group;
}

// The owning pane can replace the tab list synchronously during selection.
export function tabList(label, options, selected, pick, pane) {
  const tabs = el("div", "", "seg-group");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", label);
  options.forEach(([id, text, count], index) => {
    const active = selected === id;
    const b = button("", () => pick(id), "seg-btn" + (active ? " on" : ""));
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(active));
    b.tabIndex = active ? 0 : -1;
    b.onkeydown = event => {
      let next;
      switch (event.key) {
        case "Home": next = 0; break;
        case "End": next = options.length - 1; break;
        case "ArrowLeft": next = (index + options.length - 1) % options.length; break;
        case "ArrowRight": next = (index + 1) % options.length; break;
        default: return;
      }
      event.preventDefault();
      pick(options[next][0]);
      pane.querySelector('[role="tab"][aria-selected="true"]')?.focus();
    };
    b.append(el("span", text));
    if (count !== undefined) b.append(el("span", String(count), "vp-tab-count"));
    tabs.append(b);
  });
  return tabs;
}
