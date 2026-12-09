// Going through an archive's central directory, for extractor/central-directory.js:
// each record is checked as a record, its name run through a name-test.js
// byte test, and of the names that pass, those numbered-names.js would keep
// by number are told apart from the rest. Two lists come out, in the
// directory's order: the places of the records to keep, and the places and
// numbers of the records kept by number. Nothing about any game is in here:
// the byte test, its endings and the numbered ending come in as tables.
//
// The script hands the directory over a piece at a time (directory-walk.js),
// so the module holds about a megabyte whatever the directory's size.
//
// Built by build-wasm.js with clang --target=wasm32 -nostdlib: no libc, no
// runtime, no imports.

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;

#define NONE 0xffffffffu
// A step that found a word: the name passes.
#define FOUND 0xffffffffu

// Why a walk of a piece stopped.
#define ENDED 0u        // at the end of the piece, on a record's end
#define SHORT 1u        // a record's fixed part runs past the end of the piece
#define NOT_A_RECORD 2u // a record has no record's signature
#define LONG 3u         // a record's name, extra field or comment runs past the end

// WebAssembly is little-endian and loads from any address: one load each.
typedef u16 __attribute__((aligned(1))) u16u;
typedef u32 __attribute__((aligned(1))) u32u;
static u32 u16at(const u8 *p) { return *(const u16u *)p; }
static u32 u32at(const u8 *p) { return *(const u32u *)p; }

// Whether the bytes before `end` are `codes`, either case of a letter where
// `folds` says.
static int ends(const u8 *end, const u8 *codes, const u8 *folds, u32 n) {
  for (u32 k = n; k-- > 0;)
    if ((end[(int)k - (int)n] | folds[k]) != codes[k]) return 0;
  return 1;
}

// p4k-entry.js's walk of the extra field [x, end): whole is 0 where the
// fields do not add up, and zip64 and flags say where the last of each begins
// (NONE for none), with where it ends.
typedef struct {
  u32 whole, zip64, zip64_end, flags, flags_end;
} Fields;
static Fields walk_fields(const u8 *dir, u32 x, u32 end, int inclusive) {
  Fields w = {1, NONE, 0, NONE, 0};
  for (u32 f = x; f < end;) {
    w.whole = 0;
    if (f + 4 > end) break;
    u32 g = f + u16at(dir + f + 2) + (inclusive ? 0 : 4);
    if (g < f + 4 || g > end) break;
    w.whole = 1;
    u32 id = u16at(dir + f);
    if (id == 1) w.zip64 = f + 4, w.zip64_end = g;
    if (id == 0x5002) w.flags = f + 4, w.flags_end = g;
    f = g;
  }
  return w;
}
// p4k-entry.js's value(): the record's 32-bit value at `at`, and where it
// says it overflowed, the next ZIP64 value, which must be there and below
// 2^53.
static int value(const u8 *dir, u32 p, u32 at, Fields *w) {
  if (u32at(dir + p + at) != NONE) return 1;
  if (w->zip64 == NONE || w->zip64 + 8 > w->zip64_end || u32at(dir + w->zip64 + 4) > 0x1fffff) return 0;
  w->zip64 += 8;
  return 1;
}

// Whether the record at `p`, its name [p + 46, x) and its extra field to
// `extra_end`, is one numbered-names.js keeps by number: its name's last part
// a number from 0 to 2^32 - 1 spelled as that number is, then the ending in
// either case, after a slash or nothing, in folders unsafeArchivePath lets
// in; and its entry one p4k-entry.js's checkEntryAt reads without failing.
// The number goes to `out` (any number from 0 to 2^32 - 1, so not a sign of
// failure).
static int numbered(const u8 *dir, u32 p, u32 x, u32 extra_end, const u8 *codes, const u8 *folds, u32 n, u32 *out) {
  u32 start = p + 46;
  if (x < n || x - n <= start || !ends(dir + x, codes, folds, n)) return 0;
  u32 tail = x - n;
  // The digits before the ending, last first; an eleventh is one too many.
  int i = (int)tail - 1;
  while (i >= (int)start && (int)tail - i <= 11 && dir[i] >= '0' && dir[i] <= '9') i--;
  u32 digits = tail - 1 - (u32)i;
  if (digits < 1 || digits > 10 || (digits > 1 && dir[i + 1] == '0')) return 0;
  u64 number = 0;
  for (u32 j = (u32)i + 1; j < tail; j++) number = number * 10 + (dir[j] - '0');
  if (number > 0xffffffffull) return 0;
  if (i >= (int)start) {
    // After a slash, and in safe folders: no slash first, no colon, no part
    // that is "." or "..".
    if (dir[i] != '/' && dir[i] != '\\') return 0;
    if (dir[start] == '/' || dir[start] == '\\') return 0;
    for (u32 j = start, part = start; j <= (u32)i; j++) {
      u8 c = dir[j];
      if (c == ':') return 0;
      if (c != '/' && c != '\\') continue;
      if (dir[part] == '.' && (j - part == 1 || (j - part == 2 && dir[part + 1] == '.'))) return 0;
      part = j + 1;
    }
  }
  // The entry, as checkEntryAt reads it: the fields walked with each field's
  // length counting its header, and if they do not add up so or hold no
  // flags, without; then the flags, then size, packed size and header offset.
  Fields w = walk_fields(dir, x, extra_end, 1);
  if (!w.whole || w.flags == NONE) {
    w = walk_fields(dir, x, extra_end, 0);
    if (!w.whole) return 0;
  }
  if (w.flags != NONE && w.flags == w.flags_end) return 0;
  if (!value(dir, p, 24, &w) || !value(dir, p, 20, &w) || !value(dir, p, 42, &w)) return 0;
  *out = (u32)number;
  return 1;
}

// A 16-bit automaton, at an address the code knows, so that a step's load
// needs no addition for where the table is: the script writes it here
// (narrow_rows() says where) before walking.
static u8 narrow[65536] __attribute__((aligned(8)));
__attribute__((export_name("narrow_rows"))) u32 narrow_rows(void) { return (u32)narrow; }

// The walk of the records in [from, to), whose places are handed on with
// `base` added. `rows` is the byte test's automaton, a row of 256 steps a
// state, each step the byte offset of the next state's row, so that a step
// is a shift, two additions and a load: 16 bits each (0xffff for a word
// read) where `narrow`, which an automaton of up to 127 states fits, in the
// table above, else 32 (0xffffffff) at `rows`; `endings` its endings
// (count, then for each its length, its lowered bytes and its case bits);
// `ending` the numbered ending the same way (length 0 for none). With `all`,
// every record is kept and nothing tested. `kept` has room for a place, and
// `pairs` for a place and a number, for every 46 bytes of the piece and one
// more: no record is shorter. Answers at `head`: why it stopped,
// where (the record it did not finish, or `to`), how many places went to
// `kept` and how many pairs of place and number to `pairs`.
__attribute__((export_name("walk"))) void walk(const u8 *dir, u32 from, u32 to, u32 base, const u8 *rows, u32 is_narrow, const u8 *endings,
                                              const u8 *ending, u32 all, u32 *kept, u32 *pairs, u32 *head) {
  u32 why = ENDED, p = from, nk = 0, np = 0;
  u32 numbered_length = ending[0];
  // The bytes an ending can end with: most names end otherwise, and are done
  // with in one look.
  u8 last[256];
  for (u32 b = 0; b < 256; b++) last[b] = 0;
  for (u32 k = 0, at = 1; k < endings[0]; k++) {
    u32 n = endings[at];
    if (n) {
      u8 code = endings[at + n], fold = endings[at + 2 * n];
      for (u32 b = 0; b < 256; b++)
        if ((b | fold) == code) last[b] = 1;
    }
    at += 1 + 2 * n;
  }
  const u8 *codes = ending + 1, *folds = ending + 1 + numbered_length;
  for (;;) {
    if (p >= to) break;
    if (p + 46 > to) { why = SHORT; break; }
    if (u32at(dir + p) != 0x02014b50u) { why = NOT_A_RECORD; break; }
    u32 x = p + 46 + u16at(dir + p + 28);
    u32 extra_end = x + u16at(dir + p + 30);
    u32 next = extra_end + u16at(dir + p + 32);
    if (next > to) { why = LONG; break; }
    if (all) {
      kept[nk++] = base + p;
      p = next;
      continue;
    }
    // The byte test: a word anywhere in the name, or one of the endings.
    int passes = 0;
    if (is_narrow) {
      u32 state = 0;
      for (const u8 *q = dir + p + 46, *end = dir + x; q < end; q++) {
        state = *(const u16 *)(narrow + state + ((u32)*q << 1));
        if (state == 0xffffu) { passes = 1; break; }
      }
    } else {
      for (u32 i = p + 46, state = 0; i < x; i++) {
        state = *(const u32 *)(rows + state + ((u32)dir[i] << 2));
        if (state == FOUND) { passes = 1; break; }
      }
    }
    if (!passes && x > p + 46 && last[dir[x - 1]]) {
      const u8 *e = endings + 1;
      for (u32 k = 0; k < endings[0] && !passes; k++) {
        u32 n = e[0];
        passes = x >= p + 46 + n && ends(dir + x, e + 1, e + 1 + n, n);
        e += 1 + 2 * n;
      }
    }
    if (passes) {
      u32 number;
      if (numbered_length && numbered(dir, p, x, extra_end, codes, folds, numbered_length, &number)) {
        pairs[np++] = base + p;
        pairs[np++] = number;
      } else {
        kept[nk++] = base + p;
      }
    }
    p = next;
  }
  head[0] = why;
  head[1] = p;
  head[2] = nk;
  head[3] = np / 2;
}

// Where free memory starts, for the script that lays out its buffers.
extern u8 __heap_base;
__attribute__((export_name("heap"))) u32 heap(void) { return (u32)&__heap_base; }
