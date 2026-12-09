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
//   numbered.add(p, number)          the same for a record already known to
//                                    be one, with its number
//   numbered.addAll(pairs)           the same for [place, number, ...]
//   numbered.entries(named, places)  the whole directory to read, once every
//                                    record has been seen
//
// `nameAt(p)` and `entryAt(p)` make the name and the entry of the record at
// `p`, as the directory's reader makes every other one (central-directory.js).
// A record's place is kept in 32 bits, so the directory may be no longer than
// four gigabytes; that reader keeps nothing by number in one that is.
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
  if (dir.length > 2 ** 32) throw Error("A directory this long cannot have its names kept by number");
  const codes = Uint8Array.from(ending.toLowerCase(), (c) => c.charCodeAt(0)),
    // 32 where either case of a letter will do: the bit the cases differ by.
    folds = codes.map((code) => (code >= 97 && code <= 122 ? 32 : 0));
  let numbers = new Uint32Array(1024),
    places = new Uint32Array(1024),
    count = 0;

  function take(p, start, end) {
    const tail = end - codes.length;
    if (tail <= start) return false;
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
    add(p, number);
    return true;
  }

  // Notes the records of `pairs` ([place, number, ...]) as take() would take
  // them, by their numbers: for a reader that has told so itself
  // (directory-walk.js).
  function addAll(pairs) {
    const more = pairs.length / 2;
    if (count + more > numbers.length) {
      const size = Math.max(numbers.length * 2, count + more);
      const [n, p] = [new Uint32Array(size), new Uint32Array(size)];
      n.set(numbers.subarray(0, count));
      p.set(places.subarray(0, count));
      [numbers, places] = [n, p];
    }
    for (let i = 0; i < pairs.length; i += 2) {
      places[count] = pairs[i];
      numbers[count++] = pairs[i + 1];
    }
  }

  function add(p, number) {
    if (count === numbers.length) {
      numbers = grown(numbers);
      places = grown(places);
    }
    numbers[count] = number;
    places[count++] = p;
  }

  // The records in the order of their numbers, those of one number as the
  // directory has them: `sorted[i]` says which record is the i-th. Made when
  // a number is first asked about, by counting the numbers a byte at a time,
  // lowest byte first, each pass keeping the order it was given. That takes
  // as long whatever the numbers are. A hash table would not: numbers chosen
  // to land together in one take it minutes to fill, and an archive's names
  // are whatever its maker liked.
  let sorted;
  function sort() {
    if (sorted) return;
    let from = new Uint32Array(count),
      to = new Uint32Array(count);
    for (let k = 0; k < count; k++) from[k] = k;
    const starts = new Uint32Array(257);
    for (let shift = 0; shift < 32; shift += 8) {
      starts.fill(0);
      for (let k = 0; k < count; k++) starts[((numbers[k] >>> shift) & 255) + 1]++;
      for (let byte = 0; byte < 256; byte++) starts[byte + 1] += starts[byte];
      for (let i = 0; i < count; i++) {
        const k = from[i];
        to[starts[(numbers[k] >>> shift) & 255]++] = k;
      }
      [from, to] = [to, from];
    }
    sorted = from;
  }
  // Where in `sorted` a number's records begin, or would.
  function firstOf(number) {
    sort();
    let low = 0,
      high = count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (numbers[sorted[middle]] < number) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // The names of one number, each with where its record lies, made as the
  // Map they stand in for was: a name met again keeps its place among them
  // and takes the later record. Kept, so a number's records are gone through
  // once however often it is asked about; a number nothing has keeps nothing.
  const made = new Map();
  function namesOf(number) {
    let names = made.get(number);
    if (!names) {
      names = new Map();
      for (let i = firstOf(number); i < count && numbers[sorted[i]] === number; i++)
        names.set(nameAt(places[sorted[i]]), places[sorted[i]]);
      if (names.size) made.set(number, names);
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
    sort();
    again = new Uint8Array(count);
    latest = new Map();
    distinct = count;
    for (let i = 0, end; i < count; i = end) {
      for (end = i + 1; end < count && numbers[sorted[end]] === numbers[sorted[i]]; ) end++;
      if (end - i < 2) continue;
      const first = new Map();
      for (let j = i; j < end; j++) {
        const k = sorted[j],
          name = nameAt(places[k]),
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

  return { take, add, addAll, entries };
}
