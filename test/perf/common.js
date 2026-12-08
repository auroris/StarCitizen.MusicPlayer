// What the scripts in this folder share. They are run by hand, to time the
// archive index and the web player's first visit without the game's own
// archive; none of them is a test (docs/developing.md, "Measuring without a
// real archive").
import { createRequire } from "node:module";
import { quickLatin1 } from "../../browser/latin1.js";

export const MB = 1048576;

// The same numbers every run, from 0 up to 1: the high bits of each step,
// the low ones of such a generator repeating too soon to choose by.
export function random(seed) {
  return () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
}

// The name of the i-th entry of the rest of a game: `share` of them a
// recording named by its number, as the game's are (a few in a language's
// folder, most in Media), the others nothing the index has a use for.
const OTHER = [
  "Data/Objects/Spaceships/Ships/AEGS/Avenger/interior/textures/aegs_avenger_int_panel_",
  "Data/Textures/planets/surface/ground/architecture/concrete/concrete_panels_trim_",
  "Data/Animations/Characters/Human/male_v7/weapons/rifle/stand/locomotion/run_",
  "Data/ObjectContainers/PU/loc/mod/stanton/station/ser/hangar/medium/hangar_",
];
export function fillerName(i, rand, share = 0.4) {
  if (rand() < share) {
    const id = 2_000_000 + Math.floor(rand() * 4e9);
    return (rand() < 0.03 ? "Data/Sounds/wwise/English(US)/" : "Data/Sounds/wwise/Media/") + id + ".wem";
  }
  return OTHER[i % OTHER.length] + i + (i % 3 ? ".dds." + (i % 8) : ".caf");
}

// The web worker's Buffer: the buffer package's, with its latin1 strings made
// quick, as browser/buffer.js sets it up. Its bytes cost script more to read
// than Node's own Buffer's do, so what is timed for the web is timed on it.
export function webBuffer() {
  const { Buffer: Packaged } = createRequire(import.meta.url)("buffer/");
  quickLatin1(Packaged);
  return Packaged;
}

// Runs each of `variants` ({ label: function }) `rounds` times, in turn, so
// that whatever else the machine is doing falls on all of them alike, and
// prints the least and the middle time of each. Start node with --expose-gc
// and each run begins from a collected heap: without it, one variant's
// garbage is collected on another's time.
export function compare(variants, rounds = 7) {
  const times = Object.fromEntries(Object.keys(variants).map((label) => [label, []]));
  for (let round = 0; round < rounds; round++)
    for (const [label, run] of Object.entries(variants)) {
      globalThis.gc?.();
      const from = performance.now();
      run();
      times[label].push(performance.now() - from);
    }
  const width = Math.max(...Object.keys(times).map((label) => label.length));
  for (const [label, list] of Object.entries(times)) {
    list.sort((a, b) => a - b);
    const ms = (value) => (value < 100 ? value.toFixed(1) : value.toFixed(0)).padStart(7) + " ms";
    console.log(`  ${label.padEnd(width)}   least ${ms(list[0])}   middle ${ms(list[list.length >> 1])}`);
  }
}

// Says once, when a script that wants collections between runs has none.
export function wantsCollections() {
  if (!globalThis.gc) console.log("(run with node --expose-gc for steadier numbers)");
}
