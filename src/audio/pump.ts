// The audio pump: the engine's half of what was the app's 80 ms loop. Each
// step feeds the players their audio, settles glides and switches takes, and
// moves Music Logic's session on. It runs whether or not the page is shown,
// and draws nothing (the frame clock, ui/frame.ts, does that). `step()` does
// one pass; whatever it throws goes to `onError(message)` and the pump runs
// on. Returns the interval's id.
export const PUMP_MS = 80;

export function startPump({ step, onError, every = PUMP_MS, setInterval = globalThis.setInterval }: { step: () => void; onError: (message: string) => void; every?: number; setInterval?: typeof globalThis.setInterval }) {
  return setInterval(() => {
    try {
      step();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }, every);
}
