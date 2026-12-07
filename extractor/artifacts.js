import fs from "node:fs";
import path from "node:path";
function put(out, name, data) {
  const dest = path.join(out, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
}
export const json = (out, name, data) =>
  put(out, name, JSON.stringify(data, null, 1));

// Where an exported catalog keeps a recording, as the game stores it.
export const recordingFile = (id) => "audio/" + id + ".wem";

export function exportArtifacts(out, keepResearch) {
  const recording = (id, bytes) => put(out, recordingFile(id), bytes);
  if (!keepResearch) return { recording, standalone: (file, bytes) => put(out, "sources/" + file, bytes) };
  return {
    source: (file, bytes) => put(out, "sources/" + file, bytes),
    triggers: (rows) => json(out, "additional-triggers.json", rows),
    hierarchy: (bank, data) => json(out, "hierarchy/" + bank + ".json", data),
    recording,
  };
}
