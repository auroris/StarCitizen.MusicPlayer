// The name the page shows for a game name: the engine's prefixes dropped,
// underscores as spaces, and words split where the case changes.
export const clean = (s: unknown) =>
  String(s)
    .replace(/^MUS_Enter_Location_|^Play_|^MUS_/i, "")
    .replaceAll("_", " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2");
