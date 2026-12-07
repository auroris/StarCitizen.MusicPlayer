import path from "node:path";
import { xml, serialize, elements } from "./xml.js";
import { musicPath } from "./archive.js";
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
    bankFiles = [],
    wem = new Map(),
    standalone = [];
  const bindings = new Map(),
    extra = [],
    extraBanks = new Set(),
    names = {},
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

  let externalRecordings = 0;
  for (const file of paths) {
    const lower = file.toLowerCase();
    const selected =
      /\.(bnk|xml|ogg)$/i.test(file) &&
      (/music|(?:^|\/)(?:sc_)?mus_|jukebox|soundtrack/i.test(file) ||
        stem(file).toLowerCase() === "init");
    if (selected) sourcePaths.add(file);
    if (lower.endsWith(".wem")) {
      externalRecordings++;
      const id = stem(file);
      if (!wem.has(id) || lower.includes("/media/")) wem.set(id, file);
    }
    if (lower.endsWith(".bnk")) {
      if (selected) banks.add(file);
      bankFiles.push(file);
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
    if (!lower.endsWith(".xml") || (!selected && !lower.includes("/gameaudio/")))
      continue;
    const bytes = archive.read(file),
      text = bytes.toString("latin1");
    const musical = selected || /music|jukebox|soundtrack|piano/i.test(text);
    // Bank IDs for states, switches and game parameters are hashes of the
    // names these files declare, so they are the only source of readable names.
    const named = /Wwise(?:State|Switch|Rtpc)/.test(text);
    if (!musical && !named) continue;
    let root;
    try {
      root = xml(bytes);
    } catch (e) {
      if (selected) throw e;
      continue;
    }
    if (named)
      for (const e of elements(root))
        if (
          /^Wwise(?:State|Switch|Value|Rtpc)$/.test(e.tag) &&
          e.attrs.wwise_name
        )
          names[hash(e.attrs.wwise_name)] ??= e.attrs.wwise_name;
    if (!musical) continue;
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
        if (selected && /(?:^|\/)gameaudio\/[^/]+$/.test(lower))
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
    if (relevant && !lower.includes("dxhm"))
      for (const e of elements(root))
        if (e.tag === "WwiseFile")
          extraBanks.add(e.attrs.wwise_name?.toLowerCase());
  }
  initialBindings.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0).forEach(bind);
  extra.filter((e) => !e.file.toLowerCase().includes("dxhm")).forEach(bind);
  artifacts?.triggers(extra);
  for (const file of bankFiles)
    if (extraBanks.has(path.posix.basename(file).toLowerCase()) ||
        extraBanks.has(file.toLowerCase().replace(/^data\/sounds\/wwise\//, ""))) {
      banks.add(file);
      sourcePaths.add(file);
    }
  if (artifacts)
    for (const file of sourcePaths)
      if (!/\.(xml|bnk)$/i.test(file))
        artifacts.source(file, archive.read(file));
  return { banks, bindings, sourcePaths, standalone, wem, bankFiles, externalRecordings, names };
}
