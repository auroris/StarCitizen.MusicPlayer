// The shell store: what the header offers that the host and Music Logic
// decide, before and after the app starts. `openVersions` opens Manage
// versions where the host has it (null: no button); `busy` is set while the
// host indexes or starts, when versions cannot be switched. `liveShown`
// says whether Music Logic is shown, and `switchView` changes it once Music
// Logic can run (null until then: the switch offers the Library only).
import { signal } from "@preact/signals-core";

export function createShell() {
  return {
    openVersions: signal<(() => void) | null>(null),
    busy: signal(false),
    liveShown: signal(false),
    switchView: signal<((live: boolean) => void) | null>(null),
  };
}
export type Shell = ReturnType<typeof createShell>;
