import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Whether the module at `url` is the script node was started with. Node
// resolves symlinks and junctions in a module's own URL but not in argv[1],
// so both sides are resolved before they are compared.
export function isEntryPoint(url: string, script = process.argv[1]) {
  if (!script) return false;
  const self = fileURLToPath(url);
  try {
    return realpathSync.native(script) === realpathSync.native(self);
  } catch {
    return path.resolve(script) === self;
  }
}
