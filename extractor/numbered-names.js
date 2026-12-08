// The names in an archive's directory that are a number and an ending
// ("Data\Sounds\wwise\Media\123456789.wem"), kept without being made: of
// each, its number and where its record lies, in two arrays of numbers. The
// game's archive names hundreds of thousands of recordings so, and an index
// asks for a couple of thousand of them; a string, an entry and a row of a
// Map for every one was most of the time its directory took to read.
//
//   const numbered = numberedNames(directory, ".wem", { nameAt, entryAt });
//   numbered.take(p, start, end)     whether the record at `p`, its name in
//                                    bytes [start, end), has such a name: it
//                                    is then remembered here, and nobody
//                                    else need do anything about it
//   numbered.entries(named, places)  the whole directory to read, once every
//                                    record has been seen
//
// `nameAt(p)` and `entryAt(p)` make the name and the entry of the record at
// `p`, as the directory's reader makes every other one (central-directory.js).
//
// A name is numbered when its last part is a number from 0 to 4294967295,
// spelled as that number is (no zeros before it), and the ending, whatever
// the case of the ending's letters; and when it is a name the directory's
// reader lets in (unsafeArchivePath). Any other name is that reader's to
// make: take() says no to it.
//
// What entries() answers with reads as the Map of every name would: get, has,
// size, keys, values, entries and a loop over it say what that Map says, down
// to a name the directory has twice being its later record at its earlier
// place. An entry is made each time it is asked for. `named` is the Map of
// the names that are not numbered (`places` says where each was first met, in
// that Map's order), and `numbered` answers for the ones that are:
//
//   numbered.size           how many names there are
//   numbered.names(stem)    the names whose last part is `stem` and the
//                           ending ("123" for ".../123.wem"), as the
//                           directory orders them

// Whether the folders of a numbered name, bytes [start, stop] of `dir` (the
// last of them a slash), make it a name unsafeArchivePath refuses: a slash
// to begin with, a colon, or a part that is "." or "..". Either slash is one:
// the name's backslashes become slashes when it is made.
function unsafeFolders(dir, start, stop) {
  if (stop < start) return false;
  if (dir[start] === 47 || dir[start] === 92) return true;
  for (let i = start, part = start; i <= stop; i++) {
    const c = dir[i];
    if (c === 58) return true;
    if (c !== 47 && c !== 92) continue;
    const length = i - part;
    if (dir[part] === 46 && (length === 1 || (length === 2 && dir[part + 1] === 46))) return true;
    part = i + 1;
  }
  return false;
}

const MOST = 0xffffffff;
const grown = (numbers) => {
  const more = new Uint32Array(numbers.length * 2);
  more.set(numbers);
  return more;
};

export function numberedNames(dir, ending, { nameAt, entryAt }) {
  if (!/^[!-~]+$/.test(ending) || /[\\/:]/.test(ending))
    throw Error("A numbered name's ending is ASCII, with no slash or colon in it");
  const codes = Uint8Array.from(ending.toLowerCase(), (c) => c.charCodeAt(0)),
    // 32 where either case of a letter will do: the bit the cases differ by.
    folds = codes.map((code) => (code >= 97 && code <= 122 ? 32 : 0));
  let numbers = new Uint32Array(1024),
    places = new Uint32Array(1024),
    count = 0;

  function take(p, start, end) {
    const tail = end - codes.length;
    if (tail <= start || p > MOST) return false;
    for (let k = 0; k < codes.length; k++) if ((dir[tail + k] | folds[k]) !== codes[k]) return false;
    // The digits before the ending, last first; an eleventh is one too many.
    let i = tail - 1,
      number = 0;
    for (let scale = 1; i >= start && tail - i <= 11; i--, scale *= 10) {
      const c = dir[i];
      if (c < 48 || c > 57) break;
      number += (c - 48) * scale;
    }
    const digits = tail - 1 - i;
    if (digits < 1 || digits > 10 || number > MOST || (digits > 1 && dir[i + 1] === 48)) return false;
    if (i >= start && dir[i] !== 47 && dir[i] !== 92) return false;
    if (unsafeFolders(dir, start, i)) return false;
    if (count === numbers.length) {
      numbers = grown(numbers);
      places = grown(places);
    }
    numbers[count] = number;
    places[count++] = p;
    return true;
  }

  // The records of each number, earliest first: `slots` holds the first by
  // its number, spread over an open table, and `after` each record's next.
  // Made when a number is first asked about.
  let slots, after, shift;
  function slotOf(number) {
    let slot = Math.imul(number, 0x9e3779b1) >>> shift;
    while (slots[slot] >= 0 && numbers[slots[slot]] !== number) slot = (slot + 1) & (slots.length - 1);
    return slot;
  }
  function link() {
    if (slots) return;
    let bits = 4;
    while (2 ** bits < count * 2) bits++;
    shift = 32 - bits;
    slots = new Int32Array(2 ** bits).fill(-1);
    after = new Int32Array(count);
    for (let k = count - 1; k >= 0; k--) {
      const slot = slotOf(numbers[k]);
      after[k] = slots[slot];
      slots[slot] = k;
    }
  }

  // The names of one number, each with where its record lies, made as the
  // Map they stand in for was: a name met again keeps its place among them
  // and takes the later record. Kept, so a number is gone through once.
  const made = new Map();
  function namesOf(number) {
    let names = made.get(number);
    if (!names) {
      link();
      names = new Map();
      for (let k = slots[slotOf(number)]; k >= 0; k = after[k]) names.set(nameAt(places[k]), places[k]);
      made.set(number, names);
    }
    return names;
  }

  // The names the directory has more than once: `again` marks each record
  // whose name an earlier one had, and `latest` gives, for the earliest
  // record of such a name, the last. Only records that share a number can
  // share a name, so only their names are made to find out.
  let again, latest, distinct;
  function repeats() {
    if (again) return;
    link();
    again = new Uint8Array(count);
    latest = new Map();
    distinct = count;
    for (let slot = 0; slot < slots.length; slot++) {
      if (slots[slot] < 0 || after[slots[slot]] < 0) continue;
      const first = new Map();
      for (let k = slots[slot]; k >= 0; k = after[k]) {
        const name = nameAt(places[k]),
          earlier = first.get(name);
        if (earlier === undefined) first.set(name, k);
        else {
          again[k] = 1;
          latest.set(earlier, k);
          distinct--;
        }
      }
    }
  }

  function entries(named, namedPlaces) {
    // The number before a name's ending, as far as it can be one: a name
    // that only looks numbered is then not among that number's names.
    function numberIn(name) {
      let i = name.length - codes.length - 1,
        number = 0,
        digits = 0;
      for (let scale = 1; i >= 0 && digits <= 10; i--, digits++, scale *= 10) {
        const c = name.charCodeAt(i);
        if (c < 48 || c > 57) break;
        number += (c - 48) * scale;
      }
      return digits >= 1 && digits <= 10 && number <= MOST ? number : -1;
    }
    // Where the record of a numbered name lies; undefined for any other name.
    const placeOf = (name) => {
      const number = typeof name === "string" ? numberIn(name) : -1;
      return number < 0 ? undefined : namesOf(number).get(name);
    };
    // Every name in the order the directory first has it, `ofNamed` and
    // `ofNumbered` saying what is given of each.
    function* inOrder(ofNamed, ofNumbered) {
      repeats();
      const rest = named.entries();
      let next = rest.next(),
        n = 0,
        k = 0;
      while (!next.done || k < count) {
        if (k === count || (!next.done && namedPlaces[n] < places[k])) {
          yield ofNamed(next.value);
          next = rest.next();
          n++;
        } else {
          if (!again[k]) yield ofNumbered(places[k], places[latest.get(k) ?? k]);
          k++;
        }
      }
    }
    const all = () => inOrder((pair) => pair, (first, last) => [nameAt(first), entryAt(last)]);
    return {
      named,
      numbered: {
        get size() {
          repeats();
          return distinct;
        },
        names(stem) {
          const number = typeof stem === "string" && /^\d{1,10}$/.test(stem) ? Number(stem) : -1;
          return number >= 0 && number <= MOST && String(number) === stem ? [...namesOf(number).keys()] : [];
        },
      },
      get size() {
        repeats();
        return named.size + distinct;
      },
      has: (name) => named.has(name) || placeOf(name) !== undefined,
      get(name) {
        if (named.has(name)) return named.get(name);
        const place = placeOf(name);
        return place === undefined ? undefined : entryAt(place);
      },
      keys: () => inOrder(([name]) => name, (first) => nameAt(first)),
      values: () => inOrder(([, entry]) => entry, (first, last) => entryAt(last)),
      entries: all,
      [Symbol.iterator]: all,
    };
  }

  return { take, entries };
}
