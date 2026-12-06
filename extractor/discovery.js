import path from "node:path";
import { xml, serialize, elements } from "./xml.js";
import { musicPath } from "./archive.js";
import { scanBank } from "./bank.js";
const stem = (p) => path.posix.parse(p).name;
function hash(s) {
  let h = 2166136261;
  for (const b of Buffer.from(s.toLowerCase())) h = Math.imul(h, 16777619) ^ b;
  return String(h >>> 0);
}
export function discover(archive, artifacts) {
  const paths = [...archive.files.keys()].filter(musicPath),
    sourcePaths = new Set(),
    banks = new Set(),
    embedded = new Map(),
    wem = new Map(),
    standalone = [];
  const bindings = new Map(),
    extra = [],
    extraBanks = new Set(),
    initialBindings = [];
  function bind({ file, trigger, event }) {
    const name = event.wwise_name;
    if (!name) return;
    const id = hash(name);
    if (!bindings.has(id)) bindings.set(id, []);
    bindings.get(id).push({
      name,
      atl: trigger.atl_name ?? null,
      path: trigger.path ?? null,
      source: file,
    });
  }

  for (const file of paths) {
    const selected =
      /\.(bnk|xml|ogg)$/.test(file) &&
      (/music|(?:^|\/)(?:sc_)?mus_|jukebox|soundtrack/i.test(file) ||
        stem(file).toLowerCase() === "init");
    if (selected) sourcePaths.add(file);
    if (file.endsWith(".wem") && file.includes("/Media/"))
      wem.set(stem(file), file);
    if (file.endsWith(".bnk")) {
      if (selected && file.startsWith("Data/Sounds/wwise/")) banks.add(file);
      scanBank(archive.read(file), {
        onMedia: (id, start, length) =>
          embedded.set(id, { file, start, length }),
      });
      continue;
    }
    if (file.endsWith(".ogg") && file.startsWith("mods/JukeboxMusic/")) {
      standalone.push({
        id: stem(file),
        name: stem(file),
        audio: "sources/" + file,
        source: file,
      });
    }
    if (!file.endsWith(".xml") || (!selected && !file.includes("/GameAudio/")))
      continue;
    const bytes = archive.read(file);
    if (
      !selected &&
      !/music|jukebox|soundtrack|piano/i.test(bytes.toString("latin1"))
    )
      continue;
    let root;
    try {
      root = xml(bytes);
    } catch (e) {
      if (selected) throw e;
      continue;
    }
    if (artifacts && selected)
      artifacts.source(
        file,
        bytes.toString("ascii", 0, 7) === "CryXmlB" ? serialize(root) : bytes,
      );
    let relevant = false;
    for (const t of elements(root)) {
      if (t.tag !== "ATLTrigger") continue;
      for (const ev of t.children.filter((e) => e.tag === "WwiseEvent")) {
        const row = { file, trigger: t.attrs, event: ev.attrs };
        if (selected && /^Data\/Libs\/GameAudio\/[^/]+\.xml$/.test(file))
          initialBindings.push(row);
        if (
          !selected &&
          /music|jukebox|soundtrack|piano|(?:^|_)mus_/i.test(
            JSON.stringify(row.trigger) + JSON.stringify(row.event),
          )
        ) {
          extra.push(row);
          relevant = true;
        }
      }
    }
    if (relevant && !file.includes("DXHM"))
      for (const e of elements(root))
        if (e.tag === "WwiseFile")
          extraBanks.add("Data/Sounds/wwise/" + e.attrs.wwise_name);
  }
  initialBindings.sort((a, b) => a.file.localeCompare(b.file)).forEach(bind);
  extra.filter((e) => !e.file.includes("DXHM")).forEach(bind);
  artifacts?.triggers(extra);
  for (const file of extraBanks)
    if (archive.files.has(file)) {
      banks.add(file);
      sourcePaths.add(file);
    }
  if (artifacts)
    for (const file of sourcePaths)
      if (!file.endsWith(".xml")) artifacts.source(file, archive.read(file));
  return { banks, bindings, sourcePaths, standalone, wem, embedded };
}
