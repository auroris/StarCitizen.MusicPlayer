// Approximate seconds give slower stages more space on the bar.
export const indexWeights = {
  prepare: 1,
  scan: 3,
  dump: 1,
  catalog: 0.5,
  desktop_media: 2,
  save: 0.5,
};
const stages = Object.keys(indexWeights);
export const indexTotal = Object.values(indexWeights).reduce((sum, weight) => sum + weight, 0);

export const progressInitial = { stage: "prepare", base: 0, measured: null, started: undefined };

// The state after a progress event at `now`; unknown steps change nothing.
export function progressAdvance(state, step, done, total, now) {
  if (!Object.hasOwn(indexWeights, step)) return state;
  let next = state;
  if (step !== state.stage) {
    next = {
      stage: step,
      base: stages
        .slice(0, stages.indexOf(step))
        .reduce((sum, key) => sum + indexWeights[key], 0),
      measured: null,
      started: now,
    };
  }
  if (total > 0) next = { ...next, measured: done / total };
  return next;
}

// Where the bar heads at `now`: the stage's measured fraction, else an
// estimate easing towards 94% of the stage over about its weight in seconds.
export function progressTarget({ stage, base, measured, started }, now) {
  const weight = indexWeights[stage];
  const fraction =
    measured ?? 0.94 * (1 - Math.exp(-(now - started) / (weight * 1000)));
  return base + weight * fraction;
}

// The bar after `elapsed` ms of easing towards `target`; it never moves back.
export function progressStep(value, target, elapsed) {
  const blend = 1 - Math.exp(-Math.max(0, elapsed) / 300);
  return value + Math.max(0, target - value) * blend;
}

// Animates a <progress> bar once started; `now`, `raf` and `caf` default to
// the browser's clock and animation frames.
export function indexProgress(bar, {
  now = () => performance.now(),
  raf = (callback) => requestAnimationFrame(callback),
  caf = (handle) => cancelAnimationFrame(handle),
} = {}) {
  bar.max = indexTotal;
  bar.value = 0;
  let state = progressInitial,
    previous,
    frame;
  function animate(time) {
    bar.value = progressStep(bar.value, progressTarget(state, time), time - previous);
    previous = time;
    frame = raf(animate);
  }
  return {
    advance(step, done, total) {
      state = progressAdvance(state, step, done, total, now());
    },
    start() {
      previous = now();
      state = { ...state, started: previous };
      frame = raf(animate);
    },
    stop() {
      caf(frame);
    },
  };
}
