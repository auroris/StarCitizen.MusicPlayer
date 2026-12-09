// Putting a small WebAssembly module together from its instructions, for the
// few functions that are worth one: no compiler builds them and no file
// carries them, so every player (the web worker, the desktop app, the CLI)
// has them the same way. browser/aes.ts is built so.
//
//   const bytes = wasmModule({ name: "scan", params: 3, locals: 5, pages: 2, code: [...] });
//   const { memory, scan } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
//
// The module has one memory of `pages` pages of 64 KB, exported as "memory",
// and one function, exported as `name`, whose parameters, locals and result
// (if `result`) are all i32, but for `wideLocals` i64 locals after the rest. `code` is the function's body without its
// locals, closing END and all; the helpers below make its pieces.

// Numbers as LEB128, the way WebAssembly writes them.
export function unsigned(value: number) {
  const out = [];
  do {
    const low = value & 127;
    value >>>= 7;
    out.push(value ? low | 128 : low);
  } while (value);
  return out;
}

export function signed(value: number) {
  const out = [];
  for (;;) {
    const low = value & 127;
    value >>= 7;
    if ((value === 0 && !(low & 64)) || (value === -1 && low & 64)) return [...out, low];
    out.push(low | 128);
  }
}

function signedWide(value: bigint) {
  const out = [];
  for (;;) {
    const low = Number(value & 127n);
    value >>= 7n;
    if ((value === 0n && !(low & 64)) || (value === -1n && low & 64)) return [...out, low];
    out.push(low | 128);
  }
}

// Instructions that take an operand.
export const get = (local: number) => [0x20, local],
  set = (local: number) => [0x21, local],
  tee = (local: number) => [0x22, local],
  number = (value: number) => [0x41, ...signed(value)], // i32.const
  word = (offset: number) => [0x28, 2, ...unsigned(offset)], // i32.load
  half = (offset: number) => [0x2f, 1, ...unsigned(offset)], // i32.load16_u
  one = (offset: number) => [0x2d, 0, ...unsigned(offset)], // i32.load8_u
  store = (offset: number) => [0x36, 2, ...unsigned(offset)]; // i32.store

// Instructions that take none, and the opening of blocks and loops (with no
// result). A branch's depth follows it as one byte. Comparisons are of
// unsigned numbers.
export const ADD = 0x6a, SUB = 0x6b, AND = 0x71, OR = 0x72, XOR = 0x73, SHL = 0x74, SHR = 0x76,
  EQ = 0x46, NE = 0x47, BELOW = 0x49, ABOVE = 0x4b, NOT_ABOVE = 0x4d, NOT_BELOW = 0x4f,
  BLOCK = [0x02, 0x40], LOOP = [0x03, 0x40], BRANCH = 0x0c, BRANCH_IF = 0x0d, END = 0x0b;

// The same for 64-bit numbers, and from one width to the other.
export const wide = (value: number | bigint) => [0x42, ...signedWide(BigInt(value))], // i64.const
  WIDE_ADD = 0x7c, WIDE_TIMES = 0x7e, WIDE_ABOVE = 0x56, WIDEN = 0xad, NARROW = 0xa7;

// Blocks and loops by name, so that a branch need not count how deep it is:
//
//   const code = labelled();
//   code.loop("each", () => code.push(...get(I), ...get(X), NOT_BELOW).branchIf("each"));
//   code.bytes                       the instructions so far
//
// A branch to a block goes to its end, one to a loop back to its start.
export function labelled() {
  const bytes: number[] = [],
    open: string[] = [];
  const depth = (name: string) => {
    const at = open.lastIndexOf(name);
    if (at < 0) throw Error("No block or loop is named " + name);
    return open.length - 1 - at;
  };
  const code = {
    bytes,
    push(...items: number[]) {
      for (const item of items) bytes.push(item);
      return code;
    },
    nest(opening: number[], name: string, inside: () => void) {
      bytes.push(...opening);
      open.push(name);
      inside();
      open.pop();
      bytes.push(END);
      return code;
    },
    block: (name: string, inside: () => void) => code.nest(BLOCK, name, inside),
    loop: (name: string, inside: () => void) => code.nest(LOOP, name, inside),
    branch: (name: string) => code.push(BRANCH, depth(name)),
    branchIf: (name: string) => code.push(BRANCH_IF, depth(name)),
  };
  return code;
}

export function wasmModule({ name, params, locals, wideLocals = 0, result = false, pages, code }: { name: string; params: number; locals: number; wideLocals?: number; result?: boolean; pages: number; code: number[] }) {
  const I32 = 0x7f;
  const list = (items: number[][]) => [...unsigned(items.length), ...items.flat()],
    section = (id: number, content: number[]) => [id, ...unsigned(content.length), ...content],
    named = (text: string) => [...unsigned(text.length), ...[...text].map((c) => c.charCodeAt(0))];
  const body = [...list([...(locals ? [[...unsigned(locals), I32]] : []), ...(wideLocals ? [[...unsigned(wideLocals), 0x7e]] : [])]),
    ...code, END];
  return Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list([[0x60, ...list(Array.from({ length: params }, () => [I32])), ...list(result ? [[I32]] : [])]])),
    ...section(3, list([[0]])),
    ...section(5, list([[0, ...unsigned(pages)]])),
    ...section(7, list([[...named("memory"), 2, 0], [...named(name), 0, 0]])),
    ...section(10, list([[...unsigned(body.length), ...body]])),
  ]);
}
