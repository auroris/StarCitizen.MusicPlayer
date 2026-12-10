// Manage versions over a made-up version store: three saved versions, the
// LIVE one open with its install, and an index to import.
import "../../styles/index.css";
import { show } from "../../testing/page.tsx";
import { createShell } from "../../../state/shell.ts";
import { prefs } from "../../../state/prefs.ts";
import { versionManagerState } from "../../../state/version-manager.ts";
import { versionDialog } from "../../../state/version-dialog.ts";
import { VersionManager } from "./VersionManager.tsx";

const saved: { id: string; label: string; channel: string; build: string; cues: number; recordings: number }[] = [
  { id: "live", label: "LIVE / 4.1.0", channel: "LIVE", build: "4.1.0", cues: 10, recordings: 4 },
  { id: "ptu", label: "PTU / 4.2.0", channel: "PTU", build: "4.2.0", cues: 12, recordings: 5 },
  { id: "old", label: "LIVE / 4.0.1", channel: "LIVE", build: "4.0.1", cues: 9, recordings: 3 },
];
const db = {
  versions: async () => [...saved],
  installs: async () => [{ folder: "C:/Games/LIVE", id: "live" }],
  get: async (id: string) => ({ id }),
  remove: async (id: string) => void saved.splice(saved.findIndex((v) => v.id === id), 1),
  save: async () => saved[0],
} as never;
const storage = new Map<string, string>();
const vm = versionManagerState({
  db, prefs: prefs({ getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) } as never),
  active: { id: "live", folder: "C:/Games/LIVE" }, versions: [...saved], installs: [{ folder: "C:/Games/LIVE", id: "live" }],
});
declare global { interface Window { opened: string[]; compared: (string | null)[]; added: number; vmDialog: ReturnType<typeof versionDialog> } }
Object.assign(window, { opened: [], compared: [], added: 0 });
const shell = createShell();
const dialog = versionDialog({
  db, vm, shell,
  addInstall: () => void window.added++,
  openVersion: (id) => void window.opened.push(id),
});
window.vmDialog = dialog;
show(<VersionManager {...shell.versionManager.value!} />);
dialog.setAudioAvailable(true);
await dialog.setupComparison((older, label) => void window.compared.push(older ? label! : null));
dialog.openManager();
