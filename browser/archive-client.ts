import type { ArchiveIdentity, Catalog } from "../types/catalog.d.ts";
import type { IndexProgress } from "../types/hosts.d.ts";
import type { profiler } from "../extractor/profile.ts";

interface ArchiveMethods {
  open(file: File): ArchiveIdentity;
  mount(entries: Catalog["entries"]): void;
  adopt(entries: Catalog["entries"]): boolean;
  index(): Catalog;
  read(path: string): ArrayBuffer;
  piece(request: { path: string; from: number; frames: number }): { wav: ArrayBuffer; piece?: { start: number; frames: number; total: number } };
  profile(): ReturnType<ReturnType<typeof profiler>["report"]>;
}
export type ArchiveRequest = { [K in keyof ArchiveMethods]: { method: K; value: Parameters<ArchiveMethods[K]>[0] } }[keyof ArchiveMethods];
export interface ArchiveClient {
  close(): void;
  call<K extends keyof ArchiveMethods>(method: K, ...args: Parameters<ArchiveMethods[K]>): Promise<ReturnType<ArchiveMethods[K]>>;
}

import { workerRpc } from "../extractor/worker-rpc.ts";

// The page's side of browser/archive-worker.ts: call(method, value) resolves
// with the worker's { id, result } reply. Progress messages go to report;
// a reply for no pending call is ignored. A worker that fails stops for good:
// every pending and later call rejects, and the worker is terminated.
export function archiveClient(worker: Worker, report: (progress: IndexProgress) => void): ArchiveClient {
  const stopped = Error("The archive worker stopped. Reopen the archive to try again.");
  const rpc = workerRpc({
    on(...[type, listener]) {
      if (type === "message")
        worker.onmessage = ({ data }) => (data?.progress ? report(data.progress) : listener(data));
      if (type === "error") worker.onerror = worker.onmessageerror = () => listener(stopped);
    },
    postMessage: (message) => worker.postMessage(message),
  }, () => worker.terminate(), ({ result }) => result);
  return {
    close: () => rpc.close(stopped),
    call<K extends keyof ArchiveMethods>(method: K, ...[value]: Parameters<ArchiveMethods[K]>) {
      return rpc.request({ method, value }) as Promise<ReturnType<ArchiveMethods[K]>>;
    },
  };
}
