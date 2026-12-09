import type { XmlNode } from "./xml.ts";

import { elements } from "./xml.ts";

// Every element the functions below look at, for xml-kernel.c, which finds
// only these.
export const READ_ELEMENTS = ["ATLTrigger", "WwiseEvent", "WwiseFile", "WwiseState", "WwiseSwitch", "WwiseValue", "WwiseRtpc"];

export function* declaredNames(root: XmlNode) {
  for (const { tag, attrs } of elements(root))
    if (/^Wwise(?:State|Switch|Value|Rtpc)$/.test(tag) && attrs.wwise_name)
      yield attrs.wwise_name;
}

export function* triggerEvents(root: XmlNode) {
  for (const trigger of elements(root)) {
    if (trigger.tag !== "ATLTrigger") continue;
    for (const child of trigger.children)
      if (child.tag === "WwiseEvent")
        yield { trigger: trigger.attrs, event: child.attrs };
  }
}

export function* referencedFiles(root: XmlNode) {
  for (const { tag, attrs } of elements(root))
    if (tag === "WwiseFile" && attrs.wwise_name) yield attrs.wwise_name;
}
