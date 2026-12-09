// The frame clock: one requestAnimationFrame loop for everything on the page
// that moves with the audio (playheads, meters, level readouts, Music
// Logic's view). It runs only while the page is shown and some drawer says it
// still moves; the audio pump (audio/pump.ts) wakes it when something starts.
//
// add(draw) registers a drawer, called once a frame; it answers true while
// what it draws still moves. Returns its removal. wake() asks for a frame.
export function createFrameClock({
  requestAnimationFrame = (fn: FrameRequestCallback) => globalThis.requestAnimationFrame(fn),
  doc = document,
  onError = (_message: string) => {},
}: { requestAnimationFrame?: (fn: FrameRequestCallback) => unknown; doc?: Pick<Document, "hidden" | "addEventListener">; onError?: (message: string) => void } = {}) {
  const drawers = new Set<() => boolean | void>();
  let pending = false;

  function frame() {
    pending = false;
    if (doc.hidden) return;
    let moving = false;
    for (const draw of drawers) {
      try {
        if (draw()) moving = true;
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    }
    if (moving) wake();
  }

  function wake() {
    if (pending || doc.hidden) return;
    pending = true;
    requestAnimationFrame(frame);
  }

  // Shown again: draw what moved meanwhile.
  doc.addEventListener("visibilitychange", wake);
  return {
    add(draw: () => boolean | void) {
      drawers.add(draw);
      wake();
      return () => void drawers.delete(draw);
    },
    wake,
  };
}
export type FrameClock = ReturnType<typeof createFrameClock>;
