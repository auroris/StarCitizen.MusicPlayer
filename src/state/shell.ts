// The shell store: what the header offers that the host and Music Logic
// decide, before and after the app starts. `openVersions` opens Manage
// versions where the host has it (null: no button); `busy` is set while the
// host indexes or starts, when versions cannot be switched. `liveShown`
// says whether Music Logic is shown, and `switchView` changes it once Music
// Logic can run (null until then: the switch offers the Library only).
// `versionManager` holds the Manage versions dialog's props once the host
// has the dialog (ui/versions/version-dialog.ts), for the app to draw it.
import { signal } from "@preact/signals-core";
import type { VersionManagerProps } from "./version-manager.ts";

export function createShell() {
  return {
    openVersions: signal<(() => void) | null>(null),
    busy: signal(false),
    liveShown: signal(false),
    switchView: signal<((live: boolean) => void) | null>(null),
    versionManager: signal<VersionManagerProps | null>(null),
  };
}
export type Shell = ReturnType<typeof createShell>;
