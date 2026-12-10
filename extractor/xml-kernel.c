// The players' XML reader, in one pass over a file's bytes: which content
// words it holds (for extractor/discovery.js, which parses only the files
// worth it), and its elements with their attributes and text, as offsets into
// the bytes: only those asked for by name (the index), or all of them
// (extractor/xml.js, for a whole tree). Nothing game-specific is compiled in:
// the words and the element names come in as tables.
//
// A binary CryXML file is walked with every check readCryXml makes; one it
// would refuse is "not sure" here, and cryxml.js says what is wrong with it.
// A text file is read as XML: elements, attributes in either quote, the five
// named entities and character references (left for the script to decode in
// the values that have any), comments, CDATA and processing instructions
// (skipped), a UTF-8 byte order mark. Anything else (a DOCTYPE, a broken or
// unclosed tag, a bad entity, a second root, nesting past MAX_DEPTH) is an
// error, with what and where.
//
// fast-xml-parser, which this replaced in the players, is kept as a check:
// test/perf/xml-kernel/differential.js and fuzz.js compare the two, and
// `npm run extract -- --snapshot` reads every parsed file both ways.
//
// Built by build-wasm.js with clang --target=wasm32 -nostdlib: no libc, no
// runtime, no imports.

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;

#define NOT_SURE 1u
#define PARSED 0u
#define UNPARSED 2u
#define ERROR 3u

// The answer's head, before its records.
//   out[0]  which groups of words the file holds, a bit each
//   out[1]  PARSED, NOT_SURE (CryXML), ERROR (text), or UNPARSED (parsing
//           was not asked for)
//   out[2]  how many records follow
//   out[3]  0 for text XML, 1 for CryXML
//   out[4]  for an ERROR, what (the E_ codes below), and out[5] where
// A record, for each element asked for, in document order:
//   tag (its index in the tag table, or 0xffffffff when all are asked for
//   and it is not in it), ancestor (the record of the nearest ancestor that
//   has one, or 0xffffffff), direct (1 if that ancestor is its parent), its
//   name's offset and length, its text's offset and length (its first run of
//   text, white space trimmed; length 0 for none), attribute count, then for
//   each attribute its name's offset and length and its value's.
// A text or value length has ESCAPED set when the bytes hold an entity, a
// character reference or a tab, CR or LF, for the script to decode.
#define HEAD 6u
#define ESCAPED 0x80000000u
#define MAX_DEPTH 1024u

// What an ERROR was (out[4]).
#define E_END 1u        // the file ends inside something
#define E_OUTSIDE 2u    // text, or a second element, outside the root
#define E_NAME 3u       // a tag or attribute without a proper name
#define E_TAG 4u        // a tag broken otherwise
#define E_VALUE 5u      // an attribute value without its quotes, or with <
#define E_TWICE 6u      // an attribute twice in one tag
#define E_ENTITY 7u     // an & that is no entity or character reference
#define E_CLOSE 8u      // a closing tag of another element than the one open
#define E_DOCTYPE 9u    // a DOCTYPE
#define E_DEPTH 10u     // elements nested past MAX_DEPTH
#define E_ROOM 11u      // more to hand on than there is room for
#define E_NO_ROOT 12u   // no element at all

static u32 rd32(const u8 *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((u32)p[3] << 24); }
static u32 rd16(const u8 *p) { return p[0] | (p[1] << 8); }
static u8 fold(u8 c) { return c >= 'A' && c <= 'Z' ? c + 32 : c; }

// ── Content words ─────────────────────────────────────────────────────────
// words: count, then for each: length, flags (1: any case of ASCII letters),
// group (0–31), and its bytes. The same as JavaScript's /…/ and /…/i over the
// file as a Latin-1 string: only ASCII letters have another case there.
static u32 words_found(const u8 *in, u32 len, const u8 *words) {
  u32 count = words[0], all = 0, found = 0;
  const u8 *w[32];
  // For each first byte, which words may start there.
  u32 first[256];
  for (u32 i = 0; i < 256; i++) first[i] = 0;
  const u8 *p = words + 1;
  for (u32 k = 0; k < count && k < 32; k++) {
    w[k] = p;
    u8 c = p[3];
    first[c] |= 1u << k;
    if (p[1] & 1) {
      first[fold(c)] |= 1u << k;
      if (c >= 'a' && c <= 'z') first[c - 32] |= 1u << k;
    }
    all |= 1u << p[2];
    p += 3 + p[0];
  }
  for (u32 i = 0; i < len; i++) {
    u32 may = first[in[i]];
    while (may) {
      u32 k = __builtin_ctz(may);
      may &= may - 1;
      const u8 *word = w[k];
      u32 n = word[0], j = 1;
      if (i + n > len) continue;
      if (word[1] & 1) {
        while (j < n && fold(in[i + j]) == fold(word[3 + j])) j++;
      } else {
        while (j < n && in[i + j] == word[3 + j]) j++;
      }
      if (j == n) {
        found |= 1u << word[2];
        if (found == all) return found;
      }
    }
  }
  return found;
}

// ── Element names asked for ───────────────────────────────────────────────
// tags: count, then for each: length and its bytes. Answers the index, or
// 0xffffffff.
static u32 tag_index(const u8 *tags, const u8 *name, u32 n) {
  u32 count = tags[0];
  const u8 *p = tags + 1;
  for (u32 k = 0; k < count; k++) {
    u32 m = p[0];
    if (m == n) {
      u32 j = 0;
      while (j < n && p[1 + j] == name[j]) j++;
      if (j == n) return k;
    }
    p += 1 + m;
  }
  return 0xffffffffu;
}

// ── One scan's state ──────────────────────────────────────────────────────
// Kept on scan()'s stack and handed down, so that nothing outlives a call:
// the records written so far, whether every element is asked for, and what
// and where an ERROR was.
typedef struct {
  u32 *out;
  u32 at, cap, records;
  u32 all_elements;
  u32 err_code, err_at;
} Out;
static int put(Out *o, u32 v) {
  if (o->at >= o->cap) return 0;
  o->out[o->at++] = v;
  return 1;
}

// ── CryXML ────────────────────────────────────────────────────────────────
// Every check readCryXml (extractor/cryxml.js) makes, on every node, as it
// makes them: a file it would refuse is not sure here.
typedef struct {
  u32 node, next, own, nearest;
} Frame;

// The file and where its string table lies.
typedef struct {
  const u8 *bytes;
  u32 len, at, size;
} Strings;
// The end of the string at `i`, as cryxml.js's string(): the first zero byte
// from there (anywhere in the file), which must lie inside the table.
static int string_end(const Strings *t, u32 i, u32 *start, u32 *end) {
  u32 s = t->at + i;
  if (i > t->len || s > t->len || s < t->at) return 0;
  u32 e = s;
  while (e < t->len && t->bytes[e]) e++;
  if (e >= t->len || e >= t->at + t->size) return 0;
  *start = s;
  *end = e;
  return 1;
}

static u32 cryxml(const u8 *in, u32 len, const u8 *tags, Out *o, u8 *scratch, u32 scratch_size) {
  if (len < 44) return NOT_SURE;
  u32 nodes = rd32(in + 12), attrs = rd32(in + 20), children = rd32(in + 28), strings = rd32(in + 36);
  u32 node_count = rd32(in + 16), attr_count = rd32(in + 24), child_count = rd32(in + 32), string_size = rd32(in + 40);
  // In 64 bits, as script's numbers would be.
  unsigned long long L = len;
  if ((unsigned long long)nodes + 28ull * node_count > L || (unsigned long long)attrs + 8ull * attr_count > L ||
      (unsigned long long)children + 4ull * child_count > L || (unsigned long long)strings + string_size > L)
    return NOT_SURE;
  const Strings table = {in, len, strings, string_size};
  // A bit for each node visited, and the stack of the walk.
  u32 bits = (node_count + 7) / 8;
  if (node_count == 0 || bits + 258 * sizeof(Frame) > scratch_size) return NOT_SURE;
  u8 *visited = scratch;
  for (u32 i = 0; i < bits; i++) visited[i] = 0;
  Frame *stack = (Frame *)(scratch + ((bits + 3) & ~3u));
  long remaining = attr_count;
  u32 seen = 0;
  int depth = 0;
  // Enter node 0.
  u32 i = 0, parent_own = 0xffffffffu, parent_nearest = 0xffffffffu;
  for (;;) {
    // ── read(i, depth): the node's own checks, then its attributes.
    if (i >= node_count || (visited[i >> 3] & (1 << (i & 7))) || depth > 256 || seen >= 1000000) return NOT_SURE;
    visited[i >> 3] |= 1 << (i & 7);
    seen++;
    const u8 *p = in + nodes + 28 * i;
    u32 ts, te, xs, xe;
    if (!string_end(&table, rd32(p), &ts, &te) || !string_end(&table, rd32(p + 4), &xs, &xe)) return NOT_SURE;
    u32 na = rd16(p + 8), nc = rd16(p + 10), fa = rd32(p + 16), fc = rd32(p + 20);
    remaining -= na;
    if (remaining < 0 || (na && (unsigned long long)fa + na > attr_count) || (nc && (unsigned long long)fc + nc > child_count))
      return NOT_SURE;
    u32 tag = tag_index(tags, in + ts, te - ts), own = 0xffffffffu;
    if (tag != 0xffffffffu || o->all_elements) {
      own = o->records++;
      u32 ancestor = parent_own != 0xffffffffu ? parent_own : parent_nearest;
      if (!put(o, tag) || !put(o, ancestor) || !put(o, parent_own != 0xffffffffu) || !put(o, ts) || !put(o, te - ts) ||
          !put(o, xs) || !put(o, xe - xs) || !put(o, na))
        return NOT_SURE;
    }
    for (u32 j = 0; j < na; j++) {
      const u8 *a = in + attrs + (fa + j) * 8;
      u32 ns, ne, vs, ve;
      if (!string_end(&table, rd32(a), &ns, &ne) || !string_end(&table, rd32(a + 4), &vs, &ve)) return NOT_SURE;
      if (own != 0xffffffffu && (!put(o, ns) || !put(o, ne - ns) || !put(o, vs) || !put(o, ve - vs))) return NOT_SURE;
    }
    // Then its children, depth first.
    Frame *f = &stack[depth];
    f->node = i;
    f->next = 0;
    f->own = own;
    f->nearest = own != 0xffffffffu ? own : (parent_own != 0xffffffffu ? parent_own : parent_nearest);
    for (;;) {
      const u8 *q = in + nodes + 28 * f->node;
      u32 count = rd16(q + 10), from = rd32(q + 20);
      if (f->next < count) {
        u32 child = rd32(in + children + 4 * (from + f->next));
        f->next++;
        parent_own = f->own;
        parent_nearest = f->nearest;
        i = child;
        depth++;
        if (depth > 257) return NOT_SURE;
        break;
      }
      if (depth == 0) return PARSED;
      depth--;
      f = &stack[depth];
    }
  }
}

// ── Text XML ──────────────────────────────────────────────────────────────
static u32 text_xml(const u8 *in, u32 len, const u8 *tags, Out *o, u8 *scratch, u32 scratch_size);

// The one entry. `scratch` is room for the walk (a few hundred KB).
__attribute__((export_name("scan"))) u32 scan(const u8 *in, u32 len, const u8 *words, const u8 *tags, u32 *out, u32 cap,
                                             u32 parse, u8 *scratch, u32 scratch_size) {
  // parse: 0 never, 1 if any word was found, 2 always, 3 always and every
  // element.
  Out o = {out, HEAD, cap, 0, parse == 3, 0, 0};
  if (cap < HEAD) return 0;
  u32 cry = len >= 7 && in[0] == 'C' && in[1] == 'r' && in[2] == 'y' && in[3] == 'X' && in[4] == 'm' && in[5] == 'l' && in[6] == 'B';
  out[0] = words_found(in, len, words);
  out[3] = cry;
  out[4] = out[5] = 0;
  if (!parse || (parse == 1 && !out[0])) {
    out[1] = UNPARSED;
    out[2] = 0;
    return HEAD;
  }
  u32 status = cry ? cryxml(in, len, tags, &o, scratch, scratch_size) : text_xml(in, len, tags, &o, scratch, scratch_size);
  out[1] = status;
  out[2] = status == PARSED ? o.records : 0;
  if (status == ERROR) out[4] = o.err_code, out[5] = o.err_at;
  return status == PARSED ? o.at : HEAD;
}

static int space(u8 c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; }
// A name's bytes: ASCII letters, digits, _ - . : and any byte of a UTF-8
// sequence (whose characters are taken as they come); not a digit, - or .
// first.
static int name_byte(u8 c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '.' ||
         c == ':' || c >= 0x80;
}
static int name_start(u8 c) { return name_byte(c) && !(c >= '0' && c <= '9') && c != '-' && c != '.'; }
static int same(const u8 *a, const u8 *b, u32 n) {
  for (u32 k = 0; k < n; k++)
    if (a[k] != b[k]) return 0;
  return 1;
}
static int at(const u8 *in, u32 len, u32 i, const char *s) {
  for (u32 k = 0; s[k]; k++)
    if (i + k >= len || in[i + k] != (u8)s[k]) return 0;
  return 1;
}
// The end of the entity or character reference at `i` (an &), or 0 where
// there is none.
static u32 entity(const u8 *in, u32 len, u32 i) {
  static const char *const named[] = {"&lt;", "&gt;", "&amp;", "&quot;", "&apos;"};
  for (u32 k = 0; k < 5; k++)
    if (at(in, len, i, named[k])) {
      u32 n = 0;
      while (named[k][n]) n++;
      return i + n;
    }
  if (!at(in, len, i, "&#")) return 0;
  u32 j = i + 2, hex = j < len && in[j] == 'x', value = 0, digits = 0;
  if (hex) j++;
  for (; j < len && in[j] != ';'; j++, digits++) {
    u8 c = in[j];
    u32 d = c >= '0' && c <= '9' ? c - '0' : hex && (c | 32) >= 'a' && (c | 32) <= 'f' ? (c | 32) - 'a' + 10 : 99;
    if (d == 99) return 0;
    value = value * (hex ? 16 : 10) + d;
    if (value > 0x10ffffu) return 0;
  }
  if (j >= len || !digits) return 0;
  // A character XML allows.
  if (!(value == 9 || value == 10 || value == 13 || (value >= 0x20 && value <= 0xd7ff) || (value >= 0xe000 && value <= 0xfffd) ||
        (value >= 0x10000 && value <= 0x10ffff)))
    return 0;
  return j + 1;
}
#define FAIL(code, where) \
  do {                    \
    o->err_code = (code); \
    o->err_at = (where);  \
    return ERROR;         \
  } while (0)

// An element open: its name, its record (if it has one), the nearest
// record among it and its ancestors, and where its record keeps its text.
typedef struct {
  u32 name, length, own, nearest, text;
} Open;
#define MAX_ATTRS 256

static u32 text_xml(const u8 *in, u32 len, const u8 *tags, Out *o, u8 *scratch, u32 scratch_size) {
  Open *stack = (Open *)scratch;
  u32 most = scratch_size / sizeof(Open), depth = 0, i = 0;
  int rooted = 0;
  if (most > MAX_DEPTH) most = MAX_DEPTH;
  if (len >= 3 && in[0] == 0xef && in[1] == 0xbb && in[2] == 0xbf) i = 3;
  while (i < len) {
    u8 c = in[i];
    if (c != '<') {
      // Text: white space only outside the root; inside, its first run with
      // more than white space is its element's text.
      u32 from = i, escaped = 0;
      while (i < len && in[i] != '<') {
        if (in[i] == '&') {
          u32 e = entity(in, len, i);
          if (!e) FAIL(E_ENTITY, i);
          escaped = ESCAPED;
          i = e;
        } else {
          if (in[i] == '\r') escaped = ESCAPED;
          i++;
        }
      }
      u32 a = from, b = i;
      while (a < b && space(in[a])) a++;
      while (b > a && space(in[b - 1])) b--;
      if (a == b) continue;
      if (!depth) FAIL(E_OUTSIDE, a);
      // Where its element's record keeps its text (0 for no record), if not
      // kept already.
      Open *top = &stack[depth - 1];
      if (top->text && o->out[top->text + 1] == 0) {
        o->out[top->text] = a;
        o->out[top->text + 1] = (b - a) | escaped;
      }
      continue;
    }
    if (i + 1 >= len) FAIL(E_END, i);
    u8 d = in[i + 1];
    if (d == '!') {
      if (at(in, len, i, "<!--")) {
        u32 j = i + 4;
        while (j + 2 < len && !(in[j] == '-' && in[j + 1] == '-' && in[j + 2] == '>')) j++;
        if (j + 2 >= len) FAIL(E_END, i);
        i = j + 3;
        continue;
      }
      if (at(in, len, i, "<![CDATA[")) {
        if (!depth) FAIL(E_OUTSIDE, i);
        u32 j = i + 9;
        while (j + 2 < len && !(in[j] == ']' && in[j + 1] == ']' && in[j + 2] == '>')) j++;
        if (j + 2 >= len) FAIL(E_END, i);
        i = j + 3;
        continue;
      }
      if (at(in, len, i, "<!DOCTYPE")) FAIL(E_DOCTYPE, i);
      FAIL(E_TAG, i);
    }
    if (d == '?') {
      u32 j = i + 2;
      while (j + 1 < len && !(in[j] == '?' && in[j + 1] == '>')) j++;
      if (j + 1 >= len) FAIL(E_END, i);
      i = j + 2;
      continue;
    }
    if (d == '/') {
      // A closing tag, of the element open.
      if (!depth) FAIL(E_CLOSE, i);
      Open *top = &stack[depth - 1];
      u32 j = i + 2, n = 0;
      while (j < len && name_byte(in[j])) j++, n++;
      if (n != top->length || !same(in + i + 2, in + top->name, n)) FAIL(E_CLOSE, i);
      while (j < len && space(in[j])) j++;
      if (j >= len) FAIL(E_END, i);
      if (in[j] != '>') FAIL(E_TAG, j);
      i = j + 1;
      depth--;
      continue;
    }
    // An opening tag.
    if (rooted && !depth) FAIL(E_OUTSIDE, i);
    u32 name = i + 1, j = name;
    if (j >= len) FAIL(E_END, i);
    if (!name_start(in[j])) FAIL(E_NAME, j);
    while (j < len && name_byte(in[j])) j++;
    u32 n = j - name;
    Open *parent = depth ? &stack[depth - 1] : 0;
    u32 parent_own = parent ? parent->own : 0xffffffffu, parent_nearest = parent ? parent->nearest : 0xffffffffu;
    u32 tag = tag_index(tags, in + name, n), own = 0xffffffffu, count_at = 0, text_at = 0;
    if (tag != 0xffffffffu || o->all_elements) {
      own = o->records++;
      if (!put(o, tag) || !put(o, parent_own != 0xffffffffu ? parent_own : parent_nearest) || !put(o, parent_own != 0xffffffffu) ||
          !put(o, name) || !put(o, n))
        FAIL(E_ROOM, i);
      text_at = o->at;
      if (!put(o, 0) || !put(o, 0)) FAIL(E_ROOM, i);
      count_at = o->at;
      if (!put(o, 0)) FAIL(E_ROOM, i);
    }
    // Its attributes.
    u32 names[MAX_ATTRS], lengths[MAX_ATTRS], count = 0;
    for (;;) {
      u32 ws = j;
      while (j < len && space(in[j])) j++;
      if (j >= len) FAIL(E_END, i);
      if (in[j] == '>' || (in[j] == '/' && j + 1 < len && in[j + 1] == '>')) break;
      if (j == ws) FAIL(E_TAG, j);
      u32 an = j;
      if (!name_start(in[j])) FAIL(E_NAME, j);
      while (j < len && name_byte(in[j])) j++;
      u32 al = j - an;
      while (j < len && space(in[j])) j++;
      if (j >= len) FAIL(E_END, i);
      if (in[j] != '=') FAIL(E_TAG, j);
      j++;
      while (j < len && space(in[j])) j++;
      if (j >= len) FAIL(E_END, i);
      u8 quote = in[j];
      if (quote != '"' && quote != '\'') FAIL(E_VALUE, j);
      for (u32 a = 0; a < count; a++)
        if (lengths[a] == al && same(in + names[a], in + an, al)) FAIL(E_TWICE, an);
      if (count == MAX_ATTRS) FAIL(E_TAG, an);
      names[count] = an;
      lengths[count++] = al;
      u32 v = j + 1, e = v, escaped = 0;
      while (e < len && in[e] != quote) {
        u8 b = in[e];
        if (b == '<') FAIL(E_VALUE, e);
        if (b == '&') {
          u32 end = entity(in, len, e);
          if (!end) FAIL(E_ENTITY, e);
          escaped = ESCAPED;
          e = end;
          continue;
        }
        if (b == '\t' || b == '\r' || b == '\n') escaped = ESCAPED;
        e++;
      }
      if (e >= len) FAIL(E_END, i);
      if (own != 0xffffffffu && (!put(o, an) || !put(o, al) || !put(o, v) || !put(o, (e - v) | escaped))) FAIL(E_ROOM, i);
      j = e + 1;
    }
    if (own != 0xffffffffu) o->out[count_at] = count;
    rooted = 1;
    if (in[j] == '/') {
      // <name … />: opened and closed.
      i = j + 2;
      continue;
    }
    if (depth == most) FAIL(E_DEPTH, i);
    stack[depth].name = name;
    stack[depth].length = n;
    stack[depth].own = own;
    stack[depth].text = text_at;
    stack[depth].nearest = own != 0xffffffffu ? own : (parent_own != 0xffffffffu ? parent_own : parent_nearest);
    depth++;
    i = j + 1;
  }
  if (depth) FAIL(E_END, len);
  if (!rooted) FAIL(E_NO_ROOT, len);
  return PARSED;
}

// Where free memory starts, for the script that lays out its buffers.
extern u8 __heap_base;
__attribute__((export_name("heap"))) u32 heap(void) { return (u32)&__heap_base; }
