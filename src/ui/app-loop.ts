// The app's 80 ms loop: playheads, meters, glides and Music Logic's redraw.
// `step()` does one tick; whatever it throws goes to `onError(message)` and
// the loop runs on. Returns the interval's id.
export const LOOP_MS = 80;

export function startAppLoop({ step, onError, every = LOOP_MS, setInterval = globalThis.setInterval }: { step: () => void; onError: (message: string) => void; every?: number; setInterval?: typeof globalThis.setInterval }) {
  return setInterval(() => {
    try {
      step();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }, every);
}
