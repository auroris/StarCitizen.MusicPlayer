// 32-bit FNV-1 (multiply, then xor) over the UTF-8 bytes of text.
export function fnv1(text: string) {
  let h = 2166136261;
  for (const b of Buffer.from(text)) h = Math.imul(h, 16777619) ^ b;
  return h >>> 0;
}

// Wwise short IDs hash the lower-cased name.
export const wwiseId = (name: string) => fnv1(name.toLowerCase());
