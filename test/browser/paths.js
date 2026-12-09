// Where the browser tests keep what they make.
import path from "node:path";
import { writeArchive } from "./fixture/archive.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
export const FIXTURE = path.join(ROOT, "test-results", "fixture", "LIVE");
export const ARCHIVE = path.join(FIXTURE, "Data.p4k");
export const writeFixture = () => writeArchive(FIXTURE);
