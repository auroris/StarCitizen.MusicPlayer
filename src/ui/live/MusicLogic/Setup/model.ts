import type { LiveCondition, LiveStructure } from "../../../../../types/live.d.ts";

// When a change made under Game Inputs takes effect.
export const TIMINGS = [
  ["now", "At once", "The input changes now; the music moves when its transition allows"],
  ["beat", "Next beat", "Target the next beat (the next count in 1-2-3-4 in 4/4). The game's transition rule can make the music change later."],
  ["bar", "Next bar", "Target beat 1 of the next measure. The game's transition rule can make the music change later."],
  ["last", "Last decision point", "The piece plays on; the change is made in time for its last decision point"],
] as const;

export type GameInput = { key: string; c: LiveCondition; p?: undefined } | { key: string; p: LiveStructure["parameters"][number]; c?: undefined };

// The Game Inputs grid: the conditions, then the parameters, each keyed by
// kind and id.
export const gameInputs = (conditions: readonly LiveCondition[], parameters: LiveStructure["parameters"]): GameInput[] => [
  ...conditions.map((c) => ({ key: "c:" + c.id, c })),
  ...parameters.map((p) => ({ key: "p:" + p.id, p })),
];
// What makes a control in the grid made afresh: what it offers.
export const inputSig = (x: GameInput) => (x.c ? JSON.stringify([x.c.name, x.c.options.map((o) => [o.id, o.name])]) : x.p.name);

// The "Show unused" button: hidden while every condition is in use.
export const idleToggle = (conditions: readonly LiveCondition[], open: boolean) => {
  const idle = conditions.filter((c) => c.relevant === false).length;
  return { hidden: !idle, text: open ? "Hide unused" : "Show unused (" + idle + ")" };
};
