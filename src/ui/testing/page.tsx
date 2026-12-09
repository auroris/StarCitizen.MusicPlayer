// For component pages (test/browser/component-page.js): `show` renders a
// fixture into #root with a frame clock, and `record` gives a callback that
// notes its calls in window.calls for the spec to read.
import "@preact/signals";
import { render, type ComponentChildren } from "preact";
import { createFrameClock } from "../frame.ts";
import { FrameContext } from "../use-frame.ts";

declare global {
  interface Window { calls: unknown[][]; mounted: boolean; frameClock: ReturnType<typeof createFrameClock> }
}
window.calls = [];

export const record = (name: string) => (...args: unknown[]) => void window.calls.push([name, ...args]);

export function show(children: ComponentChildren) {
  // Drawn every frame while the page is open: fixtures move their values freely.
  const frames = (window.frameClock = createFrameClock());
  frames.add(() => true);
  render(<FrameContext.Provider value={frames}>{children}</FrameContext.Provider>, document.getElementById("root")!);
  window.mounted = true;
}
