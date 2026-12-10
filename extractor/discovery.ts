import { isCryXml } from "./cryxml.ts";
import type { Artifacts } from "./artifacts.ts";
import type { IndexableArchive } from "./archive-entry.ts";
import type { EntryMap } from "./central-directory.ts";
import type { EventBinding, StandaloneTrack } from "../types/catalog.d.ts";
import type { judge } from "./xml-oracle.ts";

type Verify = typeof judge | null;
type Trigger = { file: string; trigger: Record<string, string>; event: Record<string, string> };

import { declaredNames, triggerEvents, referencedFiles, READ_ELEMENTS } from "./game-audio-xml.ts";
import { xmlScanner } from "./xml-kernel.ts";
import path from "node:path";
import { xml, serialize } from "./xml.ts";
import { musicPath } from "./archive-entry.ts";
import { wwiseId as hash } from "./fnv.ts";
import { skipLog } from "./skipped.ts";
const stem = (p: string) => path.posix.parse(p).name;
// Banks, XML and OGG files with a music path, or named "init", are export sources.
export const isSelectedSource = (file: string) =>
  /\.(bnk|xml|ogg)$/i.test(file) &&
  (/music|(?:^|\/)(?:sc_)?mus_|jukebox|soundtrack/i.test(file) ||
    stem(file).toLowerCase() === "init");
export const standaloneTrack = (file: string) =>
  file.endsWith(".ogg") && file.startsWith("mods/JukeboxMusic/")
    ? { id: stem(file), name: stem(file), audio: "sources/" + file, source: file }
    : null;
// Triggers name banks either by file name or relative to the Wwise folder.
export const referencedBank = (file: string, names: Set<string>) =>
  names.has(path.posix.basename(file).toLowerCase()) ||
  names.has(file.toLowerCase().replace(/^data\/sounds\/wwise\//, ""));
// The XML files the index looks into: a music source's own, and every game
// audio file, for its triggers and the names it declares.
const lookedInto = (file: string, lower = file.toLowerCase(), selected = isSelectedSource(file)) =>
  lower.endsWith(".xml") && (selected || lower.includes("/gameaudio/"));

// What makes an XML file worth parsing, for xml-kernel.c: the music words,
// in any case, for its triggers (group 0); or the elements that declare
// names (game-audio-xml.ts), as written, for its names (group 1).
export const XML_WORDS = [
  ...["music", "jukebox", "soundtrack", "piano"].map((word) => ({ word, group: 0, anyCase: true })),
  ...["WwiseState", "WwiseSwitch", "WwiseRtpc"].map((word) => ({ word, group: 1, anyCase: false })),
];

// What find() asks of an XML file it reads: whether it holds the music words
// and the naming ones, and for one worth parsing, the elements the index
// reads (`root`), or null where xml.ts is to read it: when export artifacts
// are wanted, which need whole trees, and for a file the kernel will not
// read, which xml.ts then says what is wrong with.
//
// `verify` (xml-oracle.ts judge(), which `npm run extract -- --snapshot` and
// SC_MUSIC_VERIFY_XML=1 pass) also looks at every file the old way, and
// fails the index where the two differ. `scanner` is for tests.
export function looker(artifacts: Artifacts | undefined, { verify = null, scanner = xmlScanner({ words: XML_WORDS, tags: READ_ELEMENTS }) }: { verify?: Verify; scanner?: ReturnType<typeof xmlScanner> } = {}) {
  if (!scanner) throw Error("Reading XML needs WebAssembly, which this player does not have.");
  return (bytes: Buffer, selected: boolean, file: string) => {
    const found = scanner.scan(bytes, artifacts ? false : selected ? true : "found");
    const mine = { musical: selected || (found.groups & 1) !== 0, named: (found.groups & 2) !== 0, root: found.root() };
    if (verify) verify(bytes, selected, file, mine);
    return mine;
  };
}

// Which file is the recording an id names, where the archive keeps its
// recordings by number and their names were never gone through: of the files
// with that stem the last in a "media" folder, or else the first, which is
// what find() makes of the recordings it does go through. Those are `found`:
// the ones whose stem is not a number spelled as one.
function recordingFiles(found: Map<string, string>, numbered: EntryMap["numbered"]) {
  const file = (id: number) => {
    const stem = String(id);
    if (found.has(stem)) return found.get(stem);
    const names = numbered?.names(stem) ?? [];
    return names.findLast((name) => name.toLowerCase().includes("/media/")) ?? names[0];
  };
  return { has: (id: number) => file(id) !== undefined, get: file };
}

// What the index reads to find the music: a generator of rounds
// (rounds.ts), the first and only one being the XML files it looks into.
export function* discoverSteps(archive: IndexableArchive, artifacts: Artifacts | undefined, { verifyXml = null }: { verifyXml?: Verify } = {}) {
  // An archive may keep its recordings by number, their names not made
  // (central-directory.ts `numbered`): `named` is then every other name, and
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


function find(archive: IndexableArchive, artifacts: Artifacts | undefined, paths: string[], numbered: EntryMap["numbered"], verifyXml: Verify) {
  const sourcePaths = new Set<string>(),
    banks = new Set<string>(),
    bankFiles: string[] = [],
    wem = new Map<string, string>(),
    standalone: StandaloneTrack[] = [];
  const bindings = new Map<number, EventBinding[]>(),
    extra: Trigger[] = [],
    extraBanks = new Set<string>(),
    names: Record<number, string> = {},
    initialBindings: Trigger[] = [],
    skipped = skipLog();
  function bind({ file, trigger, event }: Trigger) {
    const name = event.wwise_name;
    if (!name) return;
    const id = hash(name);
    if (!bindings.has(id)) bindings.set(id, []);
    bindings.get(id)!.push({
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
  const lap = (part: keyof typeof xmlMs) => {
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
    let musical, named, root;
    try {
      ({ musical, named, root } = look(bytes, selected, file));
      lap("test");
      if (!musical && !named) continue;
    } catch (error) {
      if (selected || verifyXml) throw error;
      skipped.add("xml", file, error);
      continue;
    }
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
    wem: recordingFiles(wem, numbered),
    externalRecordings: externalRecordings + (numbered?.size ?? 0),
    // How many XML files were read, and how many of those were worth parsing.
    xmlRead, xmlParsed, xmlMs,
    skipped: skipped.rows(),
  };
}
