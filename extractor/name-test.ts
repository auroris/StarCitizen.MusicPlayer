type Word = { codes: Uint8Array; folds: Uint8Array };
export type NameFilter = ((name: string) => boolean) & { bytes?: ReturnType<typeof nameTest>["bytes"] };

// A test of archive names by the words in them: true for a name that has one
// of `within` anywhere in it, or ends in one of `ending`, whatever the case
// of its letters.
//
//   const audio = nameTest({ within: ["wwise", "music"], ending: [".bnk"] });
//   audio("Data/Sounds/Wwise/x.wem")        the name as a string
//   audio.bytes(directory, start, end)      the name as the bytes the
//                                           archive's directory holds
//
// Both say the same of the same name, being made from the same words, so a
// reader of the directory can ask `bytes` first and never make a string of a
// name that fails it (central-directory.ts): the game's archive has over a
// million names, and most are not audio.
//
// The words are ASCII. A letter in a word matches either case of itself and
// nothing else, in the string as in the bytes: the string test is a regular
// expression with the `i` flag, under which no character outside ASCII
// matches an ASCII letter, and in UTF-8 an ASCII byte is always that
// character, whatever surrounds it. Slashes and backslashes are not letters,
// so it makes no difference that the bytes still hold a name's backslashes.
const special = /[.*+?^${}()|[\]\\\/-]/g;

function compile(word: string) {
  if (!word || /[^\x00-\x7f]/.test(word)) throw Error("A name test's words are ASCII, and not empty");
  const codes = Uint8Array.from(word.toLowerCase(), (c) => c.charCodeAt(0));
  return {
    codes,
    // 32 where either case of a letter will do: the bit the cases differ by.
    folds: codes.map((code) => (code >= 97 && code <= 122 ? 32 : 0)),
    source: word.toLowerCase().replace(special, "\\$&"),
  };
}

// Whether `word` is at `at` in `bytes`. The caller sees that it fits.
function wordAt(bytes: Uint8Array, at: number, { codes, folds }: Word) {
  for (let k = 0; k < codes.length; k++) if ((bytes[at + k] | folds[k]) !== codes[k]) return false;
  return true;
}

// Finding any of several words in one pass, a table look-up for each byte
// (Aho and Corasick's automaton, its failure links worked into the table):
// names are searched a million at a time, and the letters the words begin
// with are common ones. `kind` gives each byte its column, 0 for a byte no
// word has; `step[state * kinds + kind]` is the state after it, FOUND once a
// word has been read.
const FOUND = 0xffff;
function automaton(words: Word[]) {
  const kind = new Uint8Array(256);
  let kinds = 1;
  for (const { codes, folds } of words)
    codes.forEach((code, k) => {
      if (kind[code]) return;
      kind[code] = kinds;
      if (folds[k]) kind[code - 32] = kinds;
      kinds++;
    });
  // The words as a tree of states, state 0 having read nothing.
  const tree = [new Int32Array(kinds).fill(-1)],
    ends = [false];
  for (const { codes } of words) {
    let state = 0;
    for (const code of codes) {
      if (tree[state][kind[code]] < 0) {
        tree[state][kind[code]] = tree.length;
        tree.push(new Int32Array(kinds).fill(-1));
        ends.push(false);
      }
      state = tree[state][kind[code]];
    }
    ends[state] = true;
  }
  // Where a state has no branch for a byte, it goes where the longest ending
  // of what it has read that also begins a word would go. Shallower states
  // are settled first, so that one is already known.
  const back = new Int32Array(tree.length),
    order: number[] = [];
  for (let k = 0; k < kinds; k++) {
    if (tree[0][k] < 0) tree[0][k] = 0;
    else order.push(tree[0][k]);
  }
  for (let next = 0; next < order.length; next++) {
    const state = order[next];
    if (ends[back[state]]) ends[state] = true;
    for (let k = 0; k < kinds; k++) {
      const child = tree[state][k];
      if (child < 0) tree[state][k] = tree[back[state]][k];
      else {
        back[child] = tree[back[state]][k];
        order.push(child);
      }
    }
  }
  const step = new Uint16Array(tree.length * kinds);
  tree.forEach((row, state) => row.forEach((to, k) => (step[state * kinds + k] = ends[to] ? FOUND : to)));
  return { kind, kinds, step };
}

export function nameTest({ within = [], ending = [] }: { within?: string[]; ending?: string[] }) {
  const anywhere = within.map(compile),
    last = ending.map(compile);
  const sources = [
    ...anywhere.map((word) => word.source),
    ...(last.length ? ["(?:" + last.map((word) => word.source).join("|") + ")$"] : []),
  ];
  // No words at all match no name; an empty expression would match every one.
  const pattern = sources.length ? new RegExp(sources.join("|"), "i") : /(?!)/;
  const test = (name: string) => pattern.test(name);
  const { kind, kinds, step } = automaton(anywhere);
  const testBytes = (bytes: Uint8Array, start = 0, end = bytes.length) => {
    for (let i = start, state = 0; i < end; i++) {
      state = step[state * kinds + kind[bytes[i]]];
      if (state === FOUND) return true;
    }
    for (let w = 0; w < last.length; w++)
      if (end - start >= last[w].codes.length && wordAt(bytes, end - last[w].codes.length, last[w])) return true;
    return false;
  };
  // The same test's tables, for directory-walk.ts to run it elsewhere:
  // `step` and `kind` as above, and the endings as their lowered bytes and
  // case bits. Shared, not copied, so look but do not touch.
  testBytes.tables = { kind, kinds, step, found: FOUND, endings: last.map(({ codes, folds }) => ({ codes, folds })) };
  return Object.assign(test, { bytes: testBytes });
}
