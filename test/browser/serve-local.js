// The local catalog server (server.ts) for the browser tests: writes the
// made-up archive, exports its catalog the way `npm run extract` does, and
// serves the player on it.
import path from "node:path";
import fs from "node:fs";
import { parseArgs } from "node:util";
import { writeArchive } from "./fixture/archive.js";
import { Archive } from "../../extractor/archive.ts";
import { archiveFilter } from "../../extractor/cli-options.ts";
import { exportCatalog } from "../../extractor/export.ts";
import { createServer } from "../../server.ts";

const { values } = parseArgs({ options: { port: { type: "string", default: "4281" } } });
const root = path.resolve(import.meta.dirname, "../../test-results/fixture-server");
const install = path.join(root, "LIVE"),
  catalog = path.join(root, "catalog");
fs.rmSync(root, { recursive: true, force: true });
writeArchive(install);
const archive = new Archive(install, archiveFilter(true));
try {
  await exportCatalog(archive, undefined, catalog, () => {});
} finally {
  archive.close();
}
createServer({ catalog }).listen(Number(values.port), "127.0.0.1");
