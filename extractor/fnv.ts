// 32-bit FNV-1 (multiply, then xor) over the UTF-8 bytes of text.
export function fnv1(text) {
  let h = 2166136261;
  for (const b of Buffer.from(text)) h = Math.imul(h, 16777619) ^ b;
  return h >>> 0;
}

// Wwise short IDs hash the lower-cased name; banks key them as decimal strings.
export const wwiseId = (name) => String(fnv1(name.toLowerCase()));
