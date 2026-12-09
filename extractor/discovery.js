import { declaredNames, triggerEvents, referencedFiles, READ_ELEMENTS } from "./game-audio-xml.js";
import { xmlScanner, sameElements } from "./xml-kernel.js";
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

// What makes an XML file worth parsing: the music words, in any case, for
// its triggers; or the elements that declare names (game-audio-xml.js), as
// written, for its names. As expressions, and as the same words for
// xml-kernel.c (group 0 the first, group 1 the second).
const MUSICAL = /music|jukebox|soundtrack|piano/i,
  NAMED = /Wwise(?:State|Switch|Rtpc)/;
// Their union, with no case, which can only turn away a file both would.
const MAYBE = /music|jukebox|soundtrack|piano|wwise(?:state|switch|rtpc)/i;
export const XML_WORDS = [
  ...["music", "jukebox", "soundtrack", "piano"].map((word) => ({ word, group: 0, anyCase: true })),
  ...["WwiseState", "WwiseSwitch", "WwiseRtpc"].map((word) => ({ word, group: 1, anyCase: false })),
];

// What find() asks of an XML file it reads: whether it holds the music words
// and the naming ones, and for one worth parsing, its elements as far as
// xml-kernel.c is sure of them (`root`), else null for extractor/xml.js to
// read. Without WebAssembly, or when export artifacts are wanted (which need
// whole trees), everything is xml.js's, with the words tested on the text.
//
// With `verify`, a reader of whole trees to judge by (xml-oracle.js, which
// `npm run extract -- --snapshot` and SC_MUSIC_VERIFY_XML=1 pass), every file
// is also looked at the old way, and a file where the two differ fails the
// index, naming it. `scanner` is for tests.
export function looker(artifacts, { verify = null, scanner = artifacts ? null : xmlScanner({ words: XML_WORDS, tags: READ_ELEMENTS }) } = {}) {
  const byText = (bytes, selected) => {
    const text = bytes.toString("latin1");
    // Most files have neither: one pass over the text turns those away.
    if (!selected && !MAYBE.test(text)) return { musical: false, named: false, root: null };
    return { musical: selected || MUSICAL.test(text), named: NAMED.test(text), root: null };
  };
  if (!scanner) return byText;
  const byKernel = (bytes, selected) => {
    const found = scanner.scan(bytes, selected ? true : "found");
    return { musical: selected || (found.groups & 1) !== 0, named: (found.groups & 2) !== 0, root: found.root() };
  };
  if (!verify) return byKernel;
  return (bytes, selected, file) => {
    const mine = byKernel(bytes, selected), theirs = byText(bytes, selected);
    const differ = (why) => {
      throw Error(`The XML kernel and the parser differ on ${file}: ${why}. Index without it (an older build) and report this.`);
    };
    if (mine.musical !== theirs.musical || mine.named !== theirs.named) differ("the words found");
    if (!mine.musical && !mine.named) return mine;
    let full, refused;
    try {
      full = verify(bytes);
    } catch (error) {
      refused = error;
    }
    if (mine.root) {
      if (refused) differ("the parser refuses it (" + refused.message + ")");
      const why = sameElements(mine.root, full, READ_ELEMENTS);
      if (why) differ(why);
    } else if (!refused && !isCryXml(bytes)) {
      // The kernel refused it: what it says is wrong must be.
      let mineError;
      try {
        xml(bytes);
      } catch (error) {
        mineError = error;
      }
      if (mineError) differ("the kernel refuses it (" + mineError.message + ")");
    }
    return mine;
  };
}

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
export function* discoverSteps(archive, artifacts, { verifyXml = false } = {}) {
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
  return find(archive, artifacts, paths, numbered, verifyXml);
}

export const discover = (archive, artifacts) => runRounds(discoverSteps(archive, artifacts), archive);

function find(archive, artifacts, paths, numbered, verifyXml) {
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
  const look = looker(artifacts, { verify: verifyXml });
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
    xmlRead++;
    // Bank IDs for states, switches and game parameters are hashes of the
    // names these files declare, so they are the only source of readable names.
    let { musical, named, root } = look(bytes, selected, file);
    lap("test");
    if (!musical && !named) continue;
    try {
      root ??= xml(bytes);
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
