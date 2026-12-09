// The saved versions as the version manager lists them: what a row says of
// each (channel, build, counts, whether it has audio and from where), and
// the orders they are listed and chosen in.
import type { VersionInfo, InstallRow } from "./version-store.ts";

export function parseVersionMeta(item: VersionInfo) {
  const label = String(item?.label ?? "");
  const parts = label.split(/\s*\/\s*/);
  const channel = item?.channel || (parts.length > 1 ? parts[0] : "BUILD");
  const build =
    item?.build ?? (parts.length > 1 ? parts.slice(1).join(" / ") : label);
  return {
    id: item.id,
    label,
    channel: String(channel),
    build: String(build),
    cues: Number.isSafeInteger(item?.cues) ? item.cues : null,
    recordings: Number.isSafeInteger(item?.recordings) ? item.recordings : null,
  };
}

export function channelTone(channel: string) {
  const upper = String(channel || "").toUpperCase();
  if (upper === "LIVE") return "live";
  if (upper.includes("PTU")) return "ptu";
  return "other";
}

export function sortVersions(versions: VersionInfo[]) {
  return [...versions].sort((a, b) =>
    String(b.label).localeCompare(String(a.label), undefined, {
      numeric: true,
    }),
  );
}

// A build's dotted number ("4.10.201.48085") as numbers, or null for a build
// without one (such as a hash).
function buildNumbers(item: VersionInfo) {
  const match = parseVersionMeta(item).build.match(/\d+(?:\.\d+)+/);
  return match ? match[0].split(".").map(Number) : null;
}

// Newest build first, whatever its channel: sortVersions orders by label, so
// the channel name would win over the build. Channel breaks ties; builds
// without a number go last.
export function newestFirst(versions: VersionInfo[]) {
  const compare = (a: VersionInfo, b: VersionInfo) => {
    const x = buildNumbers(a), y = buildNumbers(b);
    if (x && !y) return -1;
    if (y && !x) return 1;
    for (let i = 0; x && y && i < Math.max(x.length, y.length); i++) {
      const diff = (y[i] ?? 0) - (x[i] ?? 0);
      if (diff) return diff;
    }
    return String(b.label).localeCompare(String(a.label), undefined, { numeric: true });
  };
  return [...versions].sort(compare);
}

export function shortVersionLabel(meta: { channel: string; build: string }) {
  const build = String(meta.build || "");
  const segments = build.split(".");
  const compactBuild =
    segments.length >= 2 && /^\d+$/.test(segments[0]) && /^\d+$/.test(segments[1])
      ? segments[0] + "." + segments[1]
      : build;
  return [meta.channel, compactBuild].filter(Boolean).join(" ");
}

export function describeVersionEntry(
  item: VersionInfo,
  { installs = [], activeId = "", activeFolder = "", audioAvailable = false }: { installs?: InstallRow[]; activeId?: string; activeFolder?: string; audioAvailable?: boolean } = {},
) {
  const meta = parseVersionMeta(item);
  const isActive = Boolean(activeId && item.id === activeId);
  const matched =
    installs.find((inst) => inst.id === item.id && inst.folder === activeFolder) ??
    installs.find((inst) => inst.id === item.id) ??
    null;
  const hasAudio = isActive ? Boolean(audioAvailable) : Boolean(matched);
  const folder = hasAudio ? (isActive ? activeFolder || matched?.folder || null : matched?.folder || null) : null;

  let subtitle;
  if (item.url) {
    subtitle = "Available to download";
  } else if (hasAudio) {
    subtitle = folder || "Local installation";
  } else if (isActive && matched?.folder) {
    subtitle = "Saved folder unavailable";
  } else if (meta.cues !== null) {
    subtitle = `${meta.cues.toLocaleString()} cues · exported snapshot`;
  } else {
    subtitle = "Exported snapshot";
  }

  return {
    ...meta,
    tone: channelTone(meta.channel),
    isActive,
    hasAudio,
    folder,
    subtitle,
  };
}

// A game version's label, "LIVE / 4.1.0", skipping what is unknown.
export const gameVersionLabel = (channel: string | null | undefined, build: string | null | undefined) =>
  [channel, build].filter(value => value != null && value !== "").join(" / ");
