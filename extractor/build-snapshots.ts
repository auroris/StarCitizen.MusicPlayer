import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import project from "../package.json" with { type: "json" };
import { readSnapshotText } from "../src/catalog/index-snapshot.ts";
import { parseBuildManifest } from "./build-manifest.ts";
import { isEntryPoint } from "./entry-point.ts";
import { runExtractor } from "./run.ts";

export async function buildSnapshots(installs: string[], directory: string) {
  if (!Array.isArray(installs) || !installs.length)
    throw Error("Set config.starCitizenInstalls in package.json to the folders containing Data.p4k.");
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
    const channel = path.basename(folder).toUpperCase();
    const manifest = path.join(folder, "build_manifest.id");
    const { version } = parseBuildManifest(await readFile(manifest, "utf8"));
    if (typeof version !== "string" || !/^[\w.-]+$/.test(version))
      throw Error("Missing or invalid Data.Version in " + manifest);

    const key = channel + "/" + version;
    const [existing, ...duplicates] = published.get(key) ?? [];
    const name = existing ?? channel + "-" + version + ".json.gz";
    console.log("Building " + key + " from " + folder);
    await runExtractor(["--install", folder, "--snapshot", "--output", path.join(directory, name)],
      { replaceExisting: existing !== undefined });
    for (const duplicate of duplicates) await unlink(path.join(directory, duplicate));
    published.set(key, [name]);
  }
}

if (isEntryPoint(import.meta.url)) await buildSnapshots(project.config.starCitizenInstalls, "snapshots");
