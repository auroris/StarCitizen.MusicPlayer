// The frame clock (frame.ts) for components: useFrame(draw) calls `draw` on
// each frame the clock gives, and after each render, so a value that moves
// with the audio is written straight to the component's own element and
// nothing re-renders for it. With no clock provided, it draws after each
// render only. useWake() asks for one frame.
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef } from "preact/hooks";
import type { FrameClock } from "./frame.ts";

export const FrameContext = createContext<FrameClock | null>(null);

// Asks the clock for a frame, so what moved without a render (a fader
// dragged while nothing plays) is drawn.
export function useWake() {
  const clock = useContext(FrameContext);
  return () => clock?.wake();
}

export function useFrame(draw: () => void) {
  const clock = useContext(FrameContext);
  const latest = useRef(draw);
  latest.current = draw;
  useLayoutEffect(() => latest.current());
  useLayoutEffect(() => clock?.add(() => void latest.current()), [clock]);
}
