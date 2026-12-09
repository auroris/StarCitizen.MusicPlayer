// The index reads the archive in rounds, each of entries it can name before
// it reads any of them: the game-audio XML files (names alone decide them),
// then the music soundbanks (the XML decides them), the other soundbanks
// when a recording is still missing, and the music's recordings. Each step
// that reads (discovery.ts, catalog.ts, recordings.ts) is a generator that
// yields what its next round will read, as
//
//   { whole: [names], heads: [names] }    entries read whole, and recordings
//                                         of which only the head is read
//
// and then reads them as it always has, through archive.read and
// archive.peek. runRoundsAsync(steps, archive) hears each round before it
// runs and has archive.prefetch(round), where the archive has one, make the
// round's reads now, several at once: a promise of a function that lets the
// reads go, called when the next round starts or the steps end. What a step
// makes of the bytes, in what order, and where it fails, are the same with
// or without: a read that was not foreseen, or that could not be made ahead,
// is made when asked for.
export interface Round { whole?: string[]; heads?: string[] }
export type Prefetch = (round: Round) => Promise<() => void>;

export async function runRoundsAsync<T>(steps: Generator<Round, T>, archive: { prefetch?: Prefetch }) {
  let release;
  try {
    for (let round = steps.next(); ; round = steps.next()) {
      release?.();
      release = undefined;
      if (round.done) return round.value;
      release = await archive.prefetch?.(round.value);
    }
  } finally {
    release?.();
  }
}
