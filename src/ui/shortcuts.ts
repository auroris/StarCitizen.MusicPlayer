// The page's one keydown listener (docs/preact-refactor-plan.md 6.4): it
// finds once whether a dialog is open and whether the focus is typing, and
// gives the key to Music Logic while it is shown, else to the Library.
import { typingTarget } from "./primitives/ui.ts";

export interface KeyChecks { dialogOpen: boolean; typing: boolean }
type Handler = (event: KeyboardEvent, checks: KeyChecks) => void;

export function installShortcuts({ isLive, library, live, win = window, doc = document }: {
  isLive(): boolean; library: Handler; live(): Handler | undefined; win?: Pick<Window, "addEventListener">; doc?: Document;
}) {
  win.addEventListener("keydown", (event) => {
    const checks = { dialogOpen: Boolean(doc.querySelector("dialog[open]")), typing: typingTarget(doc.activeElement as HTMLElement | null) };
    if (isLive()) live()?.(event, checks);
    else library(event, checks);
  });
}
