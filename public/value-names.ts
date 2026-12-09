// Readable names for the game's switch, state and event names. Kept free of
// any UI so the music logic can name things without pulling in the Library.
export const spaced = (s: string) =>
  s.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2");
// Words that open most switch value names without saying anything.
const FILLER = new Set(["mus", "pu", "sc", "music", "shared", "musiclogic"]);
export function valueLabel(value: string, group: string) {
  const words = value.split("_").filter(Boolean),
    context = group.toLowerCase().split("_").filter(Boolean);
  let start = 0;
  while (
    start < words.length - 1 &&
    words[start].toLowerCase() === context[start]
  )
    start++;
  while (start < words.length - 1 && FILLER.has(words[start].toLowerCase()))
    start++;
  return spaced(words.slice(start).join("_"));
}
