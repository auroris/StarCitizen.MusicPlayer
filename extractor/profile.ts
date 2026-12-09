import type { Progress } from "./catalog.ts";
interface Counter { calls: number; bytes: number; ms: number }
interface Stage { stage: string; ms: number; [name: string]: string | number | Counter }
type OpenStage = { stage: string; started: number; before: Record<string, Counter> };

// Where the time goes when an archive is opened and indexed: its stages in
// order, and for each what was read and unpacked. Counting costs two clock
// reads a call, so it is on wherever it is wired in; nothing is printed
// unless asked for (SC_MUSIC_PROFILE for the indexer under Node, ?profile for
// the web player). No Node or DOM APIs: the browser's archive worker bundles
// it.
//
//   const profile = profiler();
//   const readAt = profile.count("read", rawReadAt);   // calls, bytes, time
//   profile.stage("directory");                        // ends the stage before
//   ...
//   profile.stage();                                   // ends the last one
//   console.table(profileRows(profile.report()));
export function profiler(now = () => performance.now()) {
  const counts: Record<string, Counter> = {}, // name -> { calls, bytes, ms }, since the start
    stages: Stage[] = [],
    notes: Record<string, unknown> = {};
  let open: OpenStage | null = null;
  const copy = () =>
    Object.fromEntries(Object.entries(counts).map(([name, c]) => [name, { ...c }]));
  // The stage under way as a row: its time, and what was counted during it.
  function row(open: OpenStage, time: number) {
    const out: Stage = { stage: open.stage, ms: time - open.started };
    for (const [name, c] of Object.entries(counts)) {
      const b = open.before[name] ?? { calls: 0, bytes: 0, ms: 0 };
      if (c.calls > b.calls)
        out[name] = { calls: c.calls - b.calls, bytes: c.bytes - b.bytes, ms: c.ms - b.ms };
    }
    return out;
  }
  return {
    // `fn`, with each call, the bytes it answers with and its time counted
    // under `name`. A call that throws is counted too, and one that answers
    // with a promise when the promise settles. Reads made at once each count
    // their own wait, so the time can add up to more than the stage's.
    count<A extends unknown[], R>(name: string, fn: (...args: A) => R): (...args: A) => R {
      const c = (counts[name] ??= { calls: 0, bytes: 0, ms: 0 });
      const counted = <T>(result: T) => {
        const bytes = result as { length?: number; byteLength?: number } | null;
        c.bytes += bytes?.length ?? bytes?.byteLength ?? 0;
        return result;
      };
      return (...args) => {
        const started = now();
        let waiting = false;
        try {
          const result = fn(...args);
          // A promise is counted when it settles, its time being the wait.
          if (typeof (result as Promise<unknown> | null)?.then === "function") {
            waiting = true;
            return Promise.resolve(result).then(counted).finally(() => {
              c.calls++;
              c.ms += now() - started;
            }) as R;
          }
          return counted(result);
        } finally {
          if (!waiting) {
            c.calls++;
            c.ms += now() - started;
          }
        }
      };
    },
    // Ends the stage under way and, given a name, starts that one. A stage
    // also shows in a browser's performance recording, as a measure.
    stage(name?: string) {
      const time = now();
      if (open) {
        stages.push(row(open, time));
        try {
          globalThis.performance?.measure?.("archive: " + open.stage, { start: open.started, end: time });
        } catch {
          // A clock of the caller's own does not line up with the page's.
        }
      }
      open = name ? { stage: name, started: time, before: copy() } : null;
    },
    // Ends the stage under way if it is `name`: for a caller whose stage
    // another may have ended and followed with its own.
    end(name: string) {
      if (open?.stage === name) this.stage();
    },
    // Something a run did that its stages do not say.
    note(name: string, value: unknown) {
      notes[name] = value;
    },
    // { stages: [{ stage, ms, [counted]: { calls, bytes, ms } }], notes },
    // the stage under way included as far as it has got.
    report() {
      return { stages: open ? [...stages, row(open, now())] : [...stages], notes: { ...notes } };
    },
  };
}

// A progress reporter (catalog.ts buildCatalogAsync's `report`) that starts a
// stage of `profile` at each new step before passing the progress on.
export function staged(profile: ReturnType<typeof profiler>, report: (progress: Progress) => void = () => {}) {
  let step: string | undefined;
  return (progress: Progress) => {
    if (progress.step !== step) profile.stage((step = progress.step));
    report(progress);
  };
}

const round = (value: number, digits = 1) => Number(value.toFixed(digits));

// A report's stages as flat rows for console.table: each stage's time, then
// per counted thing its calls, megabytes and time. `where` labels the rows
// when reports from several places are shown together.
export function profileRows({ stages }: { stages: Stage[] }, where?: string) {
  return stages.map(({ stage, ms, ...counted }) => {
    const out: Record<string, number | string> = { ...(where && { where }), stage, ms: round(ms) };
    for (const [name, c] of Object.entries(counted)) {
      if (typeof c !== "object") continue;
      out[name + "s"] = c.calls;
      out[name + " MB"] = round(c.bytes / 1048576, 2);
      out[name + " ms"] = round(c.ms);
    }
    return out;
  });
}
