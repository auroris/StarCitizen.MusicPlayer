import { mkdir, writeFile, readdir, unlink, rmdir } from "node:fs/promises";
import path from "node:path";
import { snapshotCues } from "../src/catalog/index-snapshot.ts";
import { resolveChoice } from "../src/catalog/library-resolve.ts";
import { describeVariations } from "../src/catalog/variation-state.ts";
import { clean, clock } from "../src/ui/primitives/ui.ts";

import type { Catalog } from "../types/catalog.d.ts";
const slugify = (text: unknown) => String(text).normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 96).replace(/^-|-$/g, "") || "song";

function displayName(cue: { name: string; usedSeconds?: number }) {
  return clean(cue.usedSeconds === undefined ? cue.name : cue.name.slice(0, cue.name.lastIndexOf(" · ")));
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function shareHtml(html: string, origin: string, route: string, title: string, description: string) {
  const values: Record<string, string> = { description, "og:url": origin + route,
    "og:title": title, "og:description": description };
  return html.replace(/<title>.*?<\/title>/, () => "<title>" + escape(title) + " · Star Citizen Music Player</title>")
    .replace(/(<link rel="canonical" href=")[^"]+/, (_, prefix) => prefix + values["og:url"])
    .replace(/(<meta (?:name|property)="([^"]+)" content=")([^"]*)/g,
      (tag, prefix, name) => Object.hasOwn(values, name) ? prefix + escape(values[name]) : tag);
}

// Only index.html files generated under the dedicated song output tree are retired.
async function prune(dir: string, keep: Set<string>) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await prune(file, keep);
      if (!(await readdir(file)).length) await rmdir(file);
    } else if (entry.name === "index.html" && !keep.has(file)) await unlink(file);
  }
}

export async function writeSongPages(out: string, html: string, data: Catalog | undefined, origin: string) {
  const routes = [], keep = new Set<string>();
  const root = path.join(out, "song");
  await mkdir(root, { recursive: true });
  if (data) {
    const cues = snapshotCues({ catalog: data });
    const { media, objects: nodes, segments } = data;
    const catalog = { media, segments: new Map(segments.map(s => [s.id, s])) };
    const counts = new Map(), used = new Set();
    for (const cue of cues) {
      const base = slugify(displayName(cue));
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    for (const cue of cues) {
      const name = displayName(cue), base = slugify(name);
      let slug = base;
      if (counts.get(base) > 1 || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(base))
        slug += "-" + slugify(cue.id);
      while (used.has(slug) || (slug !== base && counts.has(slug))) slug += "-2";
      used.add(slug);
      routes.push([slug, cue.id, cue.choices]);
      const variants = describeVariations(cue.choices, { nodes, media, resolve: (id: import("../src/catalog/library.ts").ChoiceId) => resolveChoice(catalog, id) });
      for (const item of variants.length ? variants : [null]) {
        const route = "/song/" + slug + "/" + (item && item.number > 1 ? "v" + item.number + "/" : "");
        const title = name + (item && variants.length > 1 ? " · Variation " + item.number + " of " + variants.length : "");
        const description = ["Star Citizen Music Player", item?.durationMs && clock(item.durationMs / 1000),
          item?.bpm && item.bpm + " BPM", item?.layers && item.layers + (item.layers === 1 ? " layer" : " layers")].filter(Boolean).join(" · ");
        const file = path.join(out, route, "index.html");
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, shareHtml(html, origin, route, title, description));
        keep.add(file);
      }
    }
  }
  await prune(root, keep);
  await writeFile(path.join(out, "song-routes.js"), "export default " + JSON.stringify(routes) + ";\n");
}
