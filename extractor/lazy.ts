// A value loaded on first use and shared by every later call. A failed load
// is forgotten, so the next call tries again instead of failing until the
// worker or process restarts. No Node or DOM APIs: browser workers bundle it.
export function lazy<T>(load: () => T | Promise<T>) {
  let pending: Promise<T> | null;
  return () =>
    (pending ??= Promise.resolve().then(load).catch((error) => {
      pending = null;
      throw error;
    }));
}

// The response to a fetch of one of the site's own files; a missing file
// fails with `missing` rather than handing an error page on as the file.
export async function fetched(request: Promise<Response> | Response, missing: string) {
  const response = await request;
  if (!response.ok) throw Error(missing);
  return response;
}
