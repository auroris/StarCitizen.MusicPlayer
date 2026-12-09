// build_manifest.id is JSON with the build under Data. Throws on invalid JSON;
// callers decide whether that matters.
function parseBuildManifest(text: string | null): { version: string | null; buildId: string | number | null } {
  const data = JSON.parse(text ?? "null")?.Data;
  return { version: data?.Version ?? null, buildId: data?.BuildId ?? null };
}

export { parseBuildManifest };
