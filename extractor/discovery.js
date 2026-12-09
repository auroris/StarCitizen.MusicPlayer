import { declaredNames, triggerEvents, referencedFiles } from "./game-audio-xml.js";
import { isCryXml } from "./cryxml.js";
import path from "node:path";
import { xml, serialize } from "./xml.js";
import { musicPath } from "./archive-entry.js";
import { wwiseId as hash } from "./fnv.js";
import { skipLog } from "./skipped.js";
import { runRounds } from "./rounds.js";
const stem = (p) => path.posix.parse(p).name;
// Banks, XML and OGG files with a music path, or named "init", are export sources.
export const isSelectedSource = (file) =>
  /\.(bnk|xml|ogg)$/i.test(file) &&
  (/music|(?:^|\/)(?:sc_)?mus_|jukebox|soundtrack/i.test(file) ||
    stem(file).toLowerCase() === "init");
export const standaloneTrack = (file) =>
  file.endsWith(".ogg") && file.startsWith("mods/JukeboxMusic/")
    ? { id: stem(file), name: stem(file), audio: "sources/" + file, source: file }
    : null;
// Triggers name banks either by file name or relative to the Wwise folder.
export const referencedBank = (file, names) =>
  names.has(path.posix.basename(file).toLowerCase()) ||
  names.has(file.toLowerCase().replace(/^data\/sounds\/wwise\//, ""));
// The XML files the index looks into: a music source's own, and every game
// audio file, for its triggers and the names it declares.
const lookedInto = (file, lower = file.toLowerCase(), selected = isSelectedSource(file)) =>
  lower.endsWith(".xml") && (selected || lower.includes("/gameaudio/"));

// Words of which an XML file must hold at least one to be worth parsing: the
// union of the two tests find() makes, with no case, so that it can only turn
// away a file both would.
const MAYBE = /music|jukebox|soundtrack|piano|wwise(?:state|switch|rtpc)/i;

// Which file is the recording an id names, where the archive keeps its
// recordings by number and their names were never gone through: of the files
// with that stem the last in a "media" folder, or else the first, which is
// what find() makes of the recordings it does go through. Those are `found`:
// the ones whose stem is not a number spelled as one.
function recordingFiles(found, numbered) {
  const file = (id) => {
    if (found.has(id)) return found.get(id);
    const names = numbered.names(id);
    return names.findLast((name) => name.toLowerCase().includes("/media/")) ?? names[0];
  };
  return { has: (id) => file(id) !== undefined, get: file };
}

// What the index reads to find the music: a generator of rounds
// (rounds.js), the first and only one being the XML files it looks into.
export function* discoverSteps(archive, artifacts) {
  // An archive may keep its recordings by number, their names not made
  // (central-directory.js `numbered`): `named` is then every other name, and
  // a recording's file is asked for by its id.
  const { named = archive.files, numbered } = archive.files;
  const paths = [...named.keys()].filter(musicPath);
  // Those files are small and many, and a build mostly writes them next to
  // one another, so they make a round of their own: a "." four from the end
  // marks the few worth asking about among hundreds of thousands of
  // recordings.
  yield { whole: paths.filter((file) => file.charCodeAt(file.length - 4) === 46 && lookedInto(file)) };
  return find(archive, artifacts, paths, numbered);
}

export const discover = (archive, artifacts) => runRounds(discoverSteps(archive, artifacts), archive);

function find(archive, artifacts, paths, numbered) {
  const sourcePaths = new Set(),
    banks = new Set(),
    bankFiles = [],
    wem = new Map(),
    standalone = [];
  const bindings = new Map(),
    extra = [],
    extraBanks = new Set(),
    names = {},
    initialBindings = [],
    skipped = skipLog();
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

  let externalRecordings = 0,
    xmlRead = 0,
    xmlParsed = 0;
  // Where the scan's time goes once a file is in hand, for the profile:
  // reading and unpacking it, testing its text, parsing it, and going
  // through what it declares.
  const xmlMs = { read: 0, test: 0, parse: 0, walk: 0 };
  let clock = performance.now();
  const lap = (part) => {
    const now = performance.now();
    xmlMs[part] += now - clock;
    clock = now;
  };
  for (const file of paths) {
    const lower = file.toLowerCase();
    const selected = isSelectedSource(file);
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
    const track = standaloneTrack(file);
    if (track) standalone.push(track);
    if (!lookedInto(file, lower, selected)) continue;
    clock = performance.now();
    const bytes = archive.read(file);
    lap("read");
    const text = bytes.toString("latin1");
    xmlRead++;
    // Most files have neither: one pass over the text turns those away, and
    // a file that may have either is tested for each as before.
    if (!selected && !MAYBE.test(text)) {
      lap("test");
      continue;
    }
    const musical = selected || /music|jukebox|soundtrack|piano/i.test(text);
    // Bank IDs for states, switches and game parameters are hashes of the
    // names these files declare, so they are the only source of readable names.
    const named = /Wwise(?:State|Switch|Rtpc)/.test(text);
    lap("test");
    if (!musical && !named) continue;
    let root;
    try {
      root = xml(bytes);
      lap("parse");
    } catch (e) {
      if (selected) throw e;
      // Only a music source's own XML is required; another one that cannot
      // be parsed costs its names and triggers, which the run reports.
      skipped.add("xml", file, e);
      continue;
    }
    xmlParsed++;
    if (named)
      for (const name of declaredNames(root)) names[hash(name)] ??= name;
    if (!musical) continue;
    if (artifacts?.source && selected)
      artifacts.source(
        file,
        isCryXml(bytes) ? serialize(root) : bytes,
      );
    let relevant = false;
    for (const { trigger, event } of triggerEvents(root)) {
      const row = { file, trigger, event };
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
    if (relevant && !lower.includes("dxhm"))
      for (const name of referencedFiles(root)) extraBanks.add(name.toLowerCase());
    lap("walk");
  }
  initialBindings.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0).forEach(bind);
  extra.filter((e) => !e.file.toLowerCase().includes("dxhm")).forEach(bind);
  artifacts?.triggers?.(extra);
  for (const file of bankFiles)
    if (referencedBank(file, extraBanks)) {
      banks.add(file);
      sourcePaths.add(file);
    }
  if (artifacts?.standalone)
    for (const track of standalone) artifacts.standalone(track.source, archive.read(track.source));
  if (artifacts?.source)
    for (const file of sourcePaths)
      if (!/\.(xml|bnk)$/i.test(file))
        artifacts.source(file, archive.read(file));
  return {
    banks, bindings, sourcePaths, standalone, bankFiles, names,
    wem: numbered ? recordingFiles(wem, numbered) : wem,
    externalRecordings: externalRecordings + (numbered?.size ?? 0),
    // How many XML files were read, and how many of those were worth parsing.
    xmlRead, xmlParsed, xmlMs,
    skipped: skipped.rows(),
  };
}
