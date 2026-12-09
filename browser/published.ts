import { identityKey, readSnapshot } from "../src/catalog/index-snapshot.ts";

// The indexes this site publishes, which browser/build.js lists from
// snapshots/: [{ id, channel, build, label, cues, recordings, url }]. `signal`
// gives up on a slow network; `fetch` is injectable for tests.
type FetchOptions = { fetch?: typeof globalThis.fetch; signal?: AbortSignal };
export type PublishedVersion = import("../src/catalog/version-store.ts").VersionInfo & { url: string };
export async function publishedList({ fetch = globalThis.fetch, signal }: FetchOptions = {}): Promise<PublishedVersion[]> {
  const response = await fetch("/snapshot-list.json", { signal });
  if (!response.ok) throw Error("Could not load the published snapshot list.");
  return response.json();
}

// One of them, downloaded and read (readSnapshot checks all it holds). It
// must be the index its row says it is.
export async function publishedSnapshot(row: PublishedVersion, { fetch = globalThis.fetch, signal }: FetchOptions = {}) {
  const response = await fetch(row.url, { signal });
  if (!response.ok) throw Error("Could not download " + row.label);
  const data = await readSnapshot(await response.blob());
  if (identityKey(data.archive) !== row.id) throw Error("Snapshot does not match " + row.label);
  return data;
}
