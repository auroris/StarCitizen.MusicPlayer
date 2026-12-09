// What the index needs of an XML file, in one pass over its bytes, for
// extractor/discovery.js: which content words it holds, and for a file that
// is to be parsed, only the elements it asks for, with their attributes, as
// offsets into the bytes. Nothing game-specific is compiled in: the words and
// the element names come in as tables.
//
// It answers only where it is sure. A binary CryXML file is walked with every
// check readCryXml makes; a text file is read only within a strict subset of
// XML. Anything else, broken or merely unusual, is "not sure", and the file
// goes to the script parsers as before, which say what is wrong with it.
//
// Built by build-xml-kernel.js with clang --target=wasm32 -nostdlib: no libc, no
// runtime, no imports.
//
// The text subset is pinned to fast-xml-parser 5.12.1, whose quirks it
// stays clear of (names it refuses or renames, how deep it nests). Any change
// to that dependency must run differential.js and fuzz.js again.

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;

#define NOT_SURE 1u
#define PARSED 0u
#define UNPARSED 2u

// The answer's head, before its records.
//   out[0]  which groups of words the file holds, a bit each
//   out[1]  PARSED, NOT_SURE, or UNPARSED (parsing was not asked for)
//   out[2]  how many records follow
//   out[3]  0 for text XML, 1 for CryXML
// A record, for each element asked for, in document order:
//   tag (its index in the tag table), ancestor (the record of the nearest
//   ancestor that has one, or 0xffffffff), direct (1 if that ancestor is its
//   parent), attribute count, then for each attribute
//   name offset, name length, value offset, value length.
#define HEAD 4u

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

// ── Output ────────────────────────────────────────────────────────────────
typedef struct {
  u32 *out;
  u32 at, cap, records;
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

static u32 strings_at, strings_size, in_len;
static const u8 *bytes;
// The end of the string at `i`, as cryxml.js's string(): the first zero byte
// from there (anywhere in the file), which must lie inside the table.
static int string_end(u32 i, u32 *start, u32 *end) {
  u32 s = strings_at + i;
  if (i > in_len || s > in_len || s < strings_at) return 0;
  u32 e = s;
  while (e < in_len && bytes[e]) e++;
  if (e >= in_len || e >= strings_at + strings_size) return 0;
  *start = s;
  *end = e;
  return 1;
}

static u32 cryxml(const u8 *in, u32 len, const u8 *tags, Out *o, u8 *scratch, u32 scratch_size) {
  if (len < 44) return NOT_SURE;
  bytes = in;
  in_len = len;
  u32 nodes = rd32(in + 12), attrs = rd32(in + 20), children = rd32(in + 28), strings = rd32(in + 36);
  u32 node_count = rd32(in + 16), attr_count = rd32(in + 24), child_count = rd32(in + 32), string_size = rd32(in + 40);
  // In 64 bits, as script's numbers would be.
  unsigned long long L = len;
  if ((unsigned long long)nodes + 28ull * node_count > L || (unsigned long long)attrs + 8ull * attr_count > L ||
      (unsigned long long)children + 4ull * child_count > L || (unsigned long long)strings + string_size > L)
    return NOT_SURE;
  strings_at = strings;
  strings_size = string_size;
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
    if (!string_end(rd32(p), &ts, &te) || !string_end(rd32(p + 4), &xs, &xe)) return NOT_SURE;
    u32 na = rd16(p + 8), nc = rd16(p + 10), fa = rd32(p + 16), fc = rd32(p + 20);
    remaining -= na;
    if (remaining < 0 || (na && (unsigned long long)fa + na > attr_count) || (nc && (unsigned long long)fc + nc > child_count))
      return NOT_SURE;
    u32 tag = tag_index(tags, in + ts, te - ts), own = 0xffffffffu;
    if (tag != 0xffffffffu) {
      own = o->records++;
      u32 ancestor = parent_own != 0xffffffffu ? parent_own : parent_nearest;
      if (!put(o, tag) || !put(o, ancestor) || !put(o, parent_own != 0xffffffffu) || !put(o, na)) return NOT_SURE;
    }
    for (u32 j = 0; j < na; j++) {
      const u8 *a = in + attrs + (fa + j) * 8;
      u32 ns, ne, vs, ve;
      if (!string_end(rd32(a), &ns, &ne) || !string_end(rd32(a + 4), &vs, &ve)) return NOT_SURE;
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

// ── Text XML, a strict subset ─────────────────────────────────────────────
static u32 text_xml(const u8 *in, u32 len, const u8 *tags, Out *o, u8 *scratch, u32 scratch_size);

// The one entry. `scratch` is room for the walk (a few hundred KB).
__attribute__((export_name("scan"))) u32 scan(const u8 *in, u32 len, const u8 *words, const u8 *tags, u32 *out, u32 cap,
                                             u32 parse, u8 *scratch, u32 scratch_size) {
  Out o = {out, HEAD, cap, 0};
  if (cap < HEAD) return 0;
  u32 cry = len >= 7 && in[0] == 'C' && in[1] == 'r' && in[2] == 'y' && in[3] == 'X' && in[4] == 'm' && in[5] == 'l' && in[6] == 'B';
  out[0] = words_found(in, len, words);
  out[3] = cry;
  // parse: 0 never, 1 if any word was found, 2 always.
  if (!parse || (parse == 1 && !out[0])) {
    out[1] = UNPARSED;
    out[2] = 0;
    return HEAD;
  }
  u32 status = cry ? cryxml(in, len, tags, &o, scratch, scratch_size) : text_xml(in, len, tags, &o, scratch, scratch_size);
  out[1] = status;
  out[2] = status == PARSED ? o.records : 0;
  return status == PARSED ? o.at : HEAD;
}

// Within this, a file reads as fast-xml-parser (extractor/xml.js) reads it,
// which works on characters where this works on bytes; anything outside it
// is not sure:
//
//   - a UTF-8 byte order mark at the start, and <?…?> before the root, of
//     ASCII bytes only; one root element, and only white space after it;
//   - names of ASCII letters, digits, _ - . : only, none that the parser
//     refuses or renames (constructor, prototype, hasOwnProperty, toString,
//     valueOf, anything beginning __); white space is space, tab, CR and LF
//     only, and no byte above 0x7f anywhere in markup;
//   - elements nested 64 deep at most (the parser refuses more than 100);
//   - attributes as name="value", no white space around the "=", each name
//     once in an element; a value holds no control
//     byte, no < > & ", and does not begin or end with white space or a byte
//     above 0x7f (the parser trims with a wider set of spaces);
//   - no & anywhere (no entities), no <! (comments, CDATA, DOCTYPE), no <?
//     once the root has begun; every element closed, by its own name.
static int space(u8 c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n'; }
static int name_byte(u8 c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '.' || c == ':';
}
typedef struct {
  u32 name, length, own, nearest;
} Open;
// A name fast-xml-parser throws on, or gives back renamed.
static int reserved(const u8 *name, u32 n) {
  static const char *const names[] = {"constructor", "prototype", "hasOwnProperty", "toString", "valueOf"};
  if (n >= 2 && name[0] == '_' && name[1] == '_') return 1;
  for (u32 k = 0; k < sizeof names / sizeof *names; k++) {
    const char *r = names[k];
    u32 j = 0;
    while (j < n && r[j] && name[j] == (u8)r[j]) j++;
    if (j == n && !r[j]) return 1;
  }
  return 0;
}
#define MAX_ATTRS 64

static u32 text_xml(const u8 *in, u32 len, const u8 *tags, Out *o, u8 *scratch, u32 scratch_size) {
  Open *stack = (Open *)scratch;
  u32 most = scratch_size / sizeof(Open), depth = 0, i = 0;
  int rooted = 0, closed = 0;
  if (most > 64) most = 64;
  if (len >= 3 && in[0] == 0xef && in[1] == 0xbb && in[2] == 0xbf) i = 3;
  while (i < len) {
    u8 c = in[i];
    if (c != '<') {
      // Text: white space only outside the root; nothing to do with it inside.
      if (c == '&') return NOT_SURE;
      if (!depth && !space(c)) return NOT_SURE;
      i++;
      continue;
    }
    if (i + 1 >= len) return NOT_SURE;
    u8 d = in[i + 1];
    if (d == '!') return NOT_SURE;
    if (d == '?') {
      if (rooted) return NOT_SURE;
      u32 j = i + 2;
      while (j + 1 < len && !(in[j] == '?' && in[j + 1] == '>')) {
        if (in[j] > 0x7f || in[j] == '<' || in[j] == '&') return NOT_SURE;
        j++;
      }
      if (j + 1 >= len) return NOT_SURE;
      i = j + 2;
      continue;
    }
    if (d == '/') {
      // A closing tag, of the element open.
      if (!depth) return NOT_SURE;
      Open *top = &stack[depth - 1];
      u32 j = i + 2, n = 0;
      while (j < len && name_byte(in[j])) j++, n++;
      if (n != top->length) return NOT_SURE;
      for (u32 k = 0; k < n; k++)
        if (in[i + 2 + k] != in[top->name + k]) return NOT_SURE;
      while (j < len && space(in[j])) j++;
      if (j >= len || in[j] != '>') return NOT_SURE;
      i = j + 1;
      if (--depth == 0) closed = 1;
      continue;
    }
    // An opening tag.
    if (closed) return NOT_SURE;
    u32 name = i + 1, j = name;
    while (j < len && name_byte(in[j])) j++;
    u32 n = j - name;
    if (!n || reserved(in + name, n)) return NOT_SURE;
    Open *parent = depth ? &stack[depth - 1] : 0;
    u32 parent_own = parent ? parent->own : 0xffffffffu, parent_nearest = parent ? parent->nearest : 0xffffffffu;
    u32 tag = tag_index(tags, in + name, n), own = 0xffffffffu, count_at = 0;
    if (tag != 0xffffffffu) {
      own = o->records++;
      if (!put(o, tag) || !put(o, parent_own != 0xffffffffu ? parent_own : parent_nearest) || !put(o, parent_own != 0xffffffffu))
        return NOT_SURE;
      count_at = o->at;
      if (!put(o, 0)) return NOT_SURE;
    }
    // Its attributes.
    u32 names[MAX_ATTRS], lengths[MAX_ATTRS], count = 0;
    for (;;) {
      u32 ws = j;
      while (j < len && space(in[j])) j++;
      if (j >= len) return NOT_SURE;
      if (in[j] == '>' || (in[j] == '/' && j + 1 < len && in[j + 1] == '>')) break;
      if (j == ws) return NOT_SURE;
      u32 an = j;
      while (j < len && name_byte(in[j])) j++;
      u32 al = j - an;
      if (!al || j + 1 >= len || in[j] != '=' || in[j + 1] != '"' || reserved(in + an, al)) return NOT_SURE;
      if (count == MAX_ATTRS) return NOT_SURE;
      for (u32 a = 0; a < count; a++) {
        if (lengths[a] != al) continue;
        u32 k = 0;
        while (k < al && in[names[a] + k] == in[an + k]) k++;
        if (k == al) return NOT_SURE;
      }
      names[count] = an;
      lengths[count++] = al;
      u32 v = j + 2, e = v;
      while (e < len && in[e] != '"') {
        u8 b = in[e];
        if (b < 0x20 || b == '<' || b == '>' || b == '&') return NOT_SURE;
        e++;
      }
      if (e >= len) return NOT_SURE;
      if (e > v && (space(in[v]) || space(in[e - 1]) || in[v] > 0x7f || in[e - 1] > 0x7f)) return NOT_SURE;
      if (own != 0xffffffffu && (!put(o, an) || !put(o, al) || !put(o, v) || !put(o, e - v))) return NOT_SURE;
      j = e + 1;
    }
    if (own != 0xffffffffu) o->out[count_at] = count;
    rooted = 1;
    if (in[j] == '/') {
      // <name … />: opened and closed.
      i = j + 2;
      if (!depth) closed = 1;
      continue;
    }
    if (depth == most) return NOT_SURE;
    stack[depth].name = name;
    stack[depth].length = n;
    stack[depth].own = own;
    stack[depth].nearest = own != 0xffffffffu ? own : (parent_own != 0xffffffffu ? parent_own : parent_nearest);
    depth++;
    i = j + 1;
  }
  return rooted && closed && !depth ? PARSED : NOT_SURE;
}

// Where free memory starts, for the script that lays out its buffers.
extern u8 __heap_base;
__attribute__((export_name("heap"))) u32 heap(void) { return (u32)&__heap_base; }
