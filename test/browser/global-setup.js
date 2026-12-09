// Writes the made-up archive the tests open (fixture/archive.js) once per run.
import { existsSync } from "node:fs";
import { writeFixture } from "./paths.js";

export default function globalSetup() {
  if (!existsSync("dist/web/index.html"))
    throw Error("dist/web holds no build: run npm run build first, or npm run test:browser.");
  writeFixture();
  return () => {};
}
