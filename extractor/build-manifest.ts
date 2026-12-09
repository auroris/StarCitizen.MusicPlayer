// build_manifest.id is JSON with the build under Data. Throws on invalid JSON;
// callers decide whether that matters.
function parseBuildManifest(text) {
  const data = JSON.parse(text)?.Data;
  return { version: data?.Version ?? null, buildId: data?.BuildId ?? null };
}

module.exports = { parseBuildManifest };
