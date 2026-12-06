import { parentPort, workerData } from "node:worker_threads";
import { Archive, musicPath } from "../extractor/archive.js";
import { buildCatalog } from "../extractor/catalog.js";
const archive = new Archive(workerData, musicPath);
try {
  const { catalog } = buildCatalog(archive, {
    report: (progress) => parentPort.postMessage({ progress }),
  });
  parentPort.postMessage({ catalog });
} finally {
  archive.close();
}
