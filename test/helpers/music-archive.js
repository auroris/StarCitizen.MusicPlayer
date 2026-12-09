// The files of a tiny game archive with music in it: a trigger file naming
// one event, a music bank in which the event plays one sound per source, and
// whatever recordings a test puts beside them. Shared by the tests that index
// an archive, in memory or through a made-up Data.p4k (p4k-builder.js).
import { bank, base, hircObject, source, w } from "./bank-builder.js";
import { wwiseId } from "../../extractor/fnv.ts";

export const EVENT = "Play_Theme";
export const PATHS = {
  xml: "Data/Libs/GameAudio/Music.xml",
  bank: "Data/Sounds/wwise/MUS_Test.bnk",
  wem: (id) => "Data/Sounds/wwise/Media/" + id + ".wem",
};
export const triggers = Buffer.from(
  `<ATLConfig><ATLTrigger atl_name="Theme"><WwiseEvent wwise_name="${EVENT}"/></ATLTrigger></ATLConfig>`);

// A music bank whose event plays a sound for each of `sources` (as
// bank-builder's source() takes them: { media, stream, plugin }); `media`
// ([[id, bytes]]) is what the bank itself holds.
export function themeBank(sources, media = []) {
  const actions = sources.map((_, i) => 100 + i),
    sounds = sources.map((_, i) => 200 + i);
  const ids = w();
  for (const id of actions) ids.id(id);
  return bank({
    media,
    objects: [
      hircObject(4, Number(wwiseId(EVENT)), w().vari(actions.length).raw(ids.build()).build()),
      // A Play action (type 4 in the high byte), its target, then no properties.
      ...actions.map((id, i) => hircObject(3, id, w().u16(0x0400).id(sounds[i]).zeros(3).build())),
      ...sources.map((s, i) => hircObject(2, sounds[i], source(s), base())),
    ],
  });
}

// An archive as catalog.js reads one, of files in memory ({ name: bytes }).
// `reads` lists the names read, in order. It cannot read part of a file (no
// peek), so recordings are indexed from whole files.
export function memoryArchive(files) {
  const reads = [];
  return {
    reads,
    build: null,
    files: new Map(Object.entries(files)),
    read(name) {
      reads.push(name);
      return files[name];
    },
    descriptor: (name) => ({
      offset: 100, size: files[name].length, packed: files[name].length, method: 0, encrypted: false,
    }),
  };
}
