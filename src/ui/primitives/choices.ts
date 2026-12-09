import { el, button } from "./ui.ts";
import { checkOptions } from "./Segmented/model.ts";

let nextGroup = 0;

// Single selection uses one option ID. Multiple selection uses an array of IDs.
type Segmented<V> = HTMLDivElement & { set(value: V): void };
export function segmented(label: string, options: readonly (readonly string[])[], pick: (value: string) => void, settings?: { multiple?: false }): Segmented<string>;
export function segmented(label: string, options: readonly (readonly string[])[], pick: (value: string[]) => void, settings: { multiple: true }): Segmented<string[]>;
export function segmented(label: string, options: readonly (readonly string[])[], pick: ((value: string) => void) | ((value: string[]) => void), { multiple = false } = {}) {
  checkOptions(options);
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
    input.onchange = () => {
      if (multiple) (pick as (values: string[]) => void)(inputs.filter(entry => entry.input.checked).map(entry => entry.id));
      else (pick as (value: string) => void)(id);
    };
    segment.append(input, el("span", text));
    group.append(segment);
    return { id, input };
  });
  return Object.assign(group, { set(value: string | string[]) {
    for (const { id, input } of inputs) {
      const checked = multiple ? value.includes(id) : value === id;
      if (input.checked !== checked) input.checked = checked;
    }
  } });
}
