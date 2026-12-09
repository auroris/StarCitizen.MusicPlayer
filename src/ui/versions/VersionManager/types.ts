// What the dialog's parts ask of their owner (version-dialog.ts), and the
// words a host may change: the types live with the store
// (state/version-manager.ts), where the shell store reads them too.
import type { ManagerWording } from "../../../state/version-manager.ts";
export type { ManagerActions, ManagerWording, VersionManagerProps } from "../../../state/version-manager.ts";
export const DESKTOP_WORDING: ManagerWording = {
  addInstall: "+ Add install…",
  addInstallTitle: "Choose a Star Citizen folder containing Data.p4k",
  emptyAddInstall: "+ Add game installation…",
  emptyCopy: "Choose a Star Citizen installation folder to play audio and use Music Logic, or import a shared index to browse tracks and compare builds.",
};
