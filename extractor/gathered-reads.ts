export type ReadAt = (offset: number, length: number) => Buffer;
export type ReadAsync = (offset: number, length: number) => Promise<Buffer>;
interface Run { start: number; end: number; bytes: Buffer | null }
interface ReadOptions { gap?: number; limit?: number; budget?: number; inFlight?: number }

// Reads of an archive that lie close together, made as one.
//
// A read costs its round trip far more than its bytes: in a browser about
// 0.4 ms each, whether for thirty bytes or sixty thousand, and 1.5 ms per
// megabyte beyond that. The index reads thousands of small files (the game's
// audio XML files) that a build mostly writes next to one another, so reading
// each on its own spends nearly all its time on round trips. The central
// directory says where everything is before anything is read, so the reads
// can be planned: stretches that touch or nearly touch become one read.
//
// `prefetchReads(spans, readAt, readAsync)` takes the stretches about to be
// read ([start, end) pairs, in any order, overlapping or not), reads each run
// of them now, several at once, and answers a readAt(offset, length) that
// serves a range lying inside a run from that one read. Any other range is
// read by readAt as it would have been, and so is everything in a run that
// could not be read ahead, so what comes back, or is thrown, is always what
// readAt itself would give. Stretches too far apart to share a read each get
// one of their own: gathering costs a stretch at most the read it would have
// cost alone.
//
// Drop the function to let the runs go.

// Two stretches closer than this are read together: skipping the gap would
// cost a round trip, which is dearer than reading it.
const GAP = 64 * 1024;
// No run grows beyond this by joining stretches (one longer stretch is a run
// of its own), so that one read stays quick.
const LIMIT = 16 * 1024 * 1024;
// All the runs are kept until the function is dropped. A plan that would hold
// more than this joins only stretches that touch, and one that still would
// is not gathered at all.
const BUDGET = 512 * 1024 * 1024;

// The runs for stretches sorted by where they start, and how many bytes they
// hold in all. Runs never overlap, so each byte is read and kept once, and a
// range lies in one run or in none: where the limit parts two stretches that
// overlap, the later run starts where the earlier one ends, and the stretch
// across that seam is read on its own when it is asked for.
function plan(spans: number[][], gap: number, limit: number) {
  const runs: Run[] = [];
  let total = 0;
  for (const [start, end] of spans) {
    const last = runs.at(-1);
    if (last && end <= last.end) continue;
    if (last && start - last.end <= gap && end - last.start <= limit) {
      total += end - last.end;
      last.end = end;
    } else {
      const from = last ? Math.max(start, last.end) : start;
      runs.push({ start: from, end, bytes: null });
      total += end - from;
    }
  }
  return { runs, total };
}

// The runs for `spans` within the budget, or null when none fit it.
function runsFor(spans: number[][], { gap = GAP, limit = LIMIT, budget = BUDGET }: ReadOptions = {}) {
  const sorted = spans
    .filter(([start, end]) => Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let { runs, total } = plan(sorted, gap, limit);
  if (total > budget) ({ runs, total } = plan(sorted, 0, limit));
  return total > budget ? null : runs;
}

// Every run read now, `readAsync(offset, length)` (a promise of the bytes)
// making up to `inFlight` reads at once: a promise of the readAt. A run that
// cannot be read this way is left to be read when asked for, so whatever
// fails fails there and then, with what readAt says, never here.
export async function prefetchReads(spans: number[][], readAt: ReadAt, readAsync: ReadAsync, { inFlight = 8, ...options }: ReadOptions = {}) {
  const runs = runsFor(spans, options);
  if (!runs) return readAt;
  let next = 0;
  const reader = async () => {
    while (next < runs.length) {
      const run = runs[next++];
      try {
        const bytes = await readAsync(run.start, run.end - run.start);
        if (bytes.length === run.end - run.start) run.bytes ??= bytes;
      } catch {
        // Given up: what lies in it is read as it would have been, when asked
        // for, which says what is wrong.
        run.end = run.start;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(inFlight, runs.length) }, reader));
  return servedFrom(runs, readAt);
}

// A readAt answering from `runs`, each read when first wanted if it has not
// been already.
function servedFrom(runs: Run[], readAt: ReadAt) {
  return (offset: number, length: number) => {
    // The last run starting at or before the offset.
    let low = 0,
      high = runs.length - 1,
      found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (runs[middle].start <= offset) {
        found = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    const run = runs[found];
    // Only whole bytes inside a run are answered from it. Anything else is
    // the reader's to answer, a range it would refuse included.
    if (!run || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length < 0 ||
        offset + length > run.end)
      return readAt(offset, length);
    if (!run.bytes) {
      try {
        run.bytes = readAt(run.start, run.end - run.start);
      } catch {
        // The run cannot be read (a stretch reached past the archive's end,
        // or the archive is failing): it is given up, and this range and
        // any later one in it are read as they would have been, which says
        // what is wrong if anything is.
        run.end = run.start;
        return readAt(offset, length);
      }
    }
    return run.bytes.subarray(offset - run.start, offset - run.start + length);
  };
}
