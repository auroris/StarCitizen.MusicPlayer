// What the dialog's parts ask of their owner (version-dialog.ts), and the
// words a host may change.
export interface ManagerActions {
  select(id: string): void;
  activate(id: string): void;
  toggleCompare(id: string): void;
  exportVersion(id: string, label: string): void;
  remove(id: string, label: string): void;
  clearCompare(): void;
  commit(): void;
  addInstall(): void;
  importFile(file: File): void;
}
export interface ManagerWording {
  addInstall: string;
  addInstallTitle: string;
  emptyAddInstall: string;
  emptyCopy: string;
}
export const DESKTOP_WORDING: ManagerWording = {
  addInstall: "+ Add install…",
  addInstallTitle: "Choose a Star Citizen folder containing Data.p4k",
  emptyAddInstall: "+ Add game installation…",
  emptyCopy: "Choose a Star Citizen installation folder to play audio and use Music Logic, or import a shared index to browse tracks and compare builds.",
};
