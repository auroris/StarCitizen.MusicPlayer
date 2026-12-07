import { el, button } from "../ui.js";

export function segmented(label, options, pick) {
  const group = el("div", "", "seg-group");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  const buttons = options.map(([id, text, hint]) => {
    const b = button(text, () => pick(id), "seg-btn");
    if (hint) b.title = hint;
    group.append(b);
    return [id, b];
  });
  group.set = (value) => {
    for (const [id, b] of buttons) {
      const pressed = String(id === value);
      if (b.getAttribute("aria-pressed") !== pressed) b.setAttribute("aria-pressed", pressed);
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
