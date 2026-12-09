import fs from "node:fs";
import path from "node:path";
function put(out: string, name: string, data: string | Uint8Array) {
  const dest = path.join(out, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
}
export const json = (out: string, name: string, data: unknown) =>
  put(out, name, JSON.stringify(data, null, 1));

// Where an exported catalog keeps a recording, as the game stores it.
export const recordingFile = (id: number) => "audio/" + id + ".wem";

export function exportArtifacts(out: string, keepResearch: boolean) {
  const recording = (id: number, bytes: Buffer) => put(out, recordingFile(id), bytes);
  if (!keepResearch) return { recording, standalone: (file: string, bytes: Buffer) => put(out, "sources/" + file, bytes) };
  return {
    source: (file: string, bytes: string | Buffer) => put(out, "sources/" + file, bytes),
    triggers: (rows: unknown) => json(out, "additional-triggers.json", rows),
    hierarchy: (bank: string, data: unknown) => json(out, "hierarchy/" + bank + ".json", data),
    recording,
  };
}

export type Artifacts = ReturnType<typeof exportArtifacts>;
