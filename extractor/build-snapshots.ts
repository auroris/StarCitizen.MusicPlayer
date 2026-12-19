import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import project from "../package.json" with { type: "json" };
import { readSnapshotText } from "../src/catalog/index-snapshot.ts";
import { parseBuildManifest } from "./build-manifest.ts";
import { isEntryPoint } from "./entry-point.ts";
import { extract } from "./extract.ts";
import { noArgs, requireFile, usageError } from "../cli/help.ts";

const cli = isEntryPoint(import.meta.url);

export class SnapshotManifestError extends Error {}

async function snapshotVersion(folder: string) {
  const manifest = path.join(folder, "build_manifest.id");
  try {
    const { version } = parseBuildManifest(await readFile(manifest, "utf8"));
    if (typeof version === "string" && /^[\w.-]+$/.test(version)) return version;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new SnapshotManifestError("Automatic snapshot naming requires " + manifest);
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new SnapshotManifestError("Missing or invalid Data.Version in " + manifest);
}

export async function buildSnapshots(installs: string[], directory = "snapshots") {
  if (!Array.isArray(installs) || !installs.length || installs.some(folder => typeof folder !== "string" || !folder.trim())) {
    const message = "Set config.starCitizenInstalls in package.json to the folders containing Data.p4k.";
    if (cli) usageError("snapshots", message);
    throw Error(message);
  }
  await mkdir(directory, { recursive: true });

  // Match on the embedded channel and build even when the index layout is obsolete.
  const published = new Map<string, string[]>();
  for (const name of (await readdir(directory)).sort()) {
    if (!/\.json(?:\.gz)?$/i.test(name)) continue;
    const bytes = await readFile(path.join(directory, name));
    const data = JSON.parse(await readSnapshotText(new Blob([bytes])));
    if (data?.format !== "sc-music-index" || typeof data.channel !== "string" || !data.catalog?.build) continue;
    const key = data.channel.toUpperCase() + "/" + data.catalog.build;
    const names = published.get(key) ?? [];
    names.push(name);
    published.set(key, names);
  }

  for (const install of installs) {
    const folder = path.resolve(install);
    if (cli) requireFile("snapshots", folder, "Data.p4k");
    const channel = path.basename(folder).toUpperCase();
    const version = await snapshotVersion(folder);

    const key = channel + "/" + version;
    const [existing, ...duplicates] = published.get(key) ?? [];
    const name = existing ?? channel + "-" + version + ".json.gz";
    console.log("Building " + key + " from " + folder);
    await extract({ folder, dest: path.join(directory, name), snapshot: true, replaceExisting: existing !== undefined });
    for (const duplicate of duplicates) await unlink(path.join(directory, duplicate));
    published.set(key, [name]);
  }
}

if (cli) {
  noArgs("snapshots");
  await buildSnapshots(project.config?.starCitizenInstalls).catch(error => {
    if (error instanceof SnapshotManifestError) usageError("snapshots", error);
    throw error;
  });
}
