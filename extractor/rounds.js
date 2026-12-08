// The index reads the archive in rounds, each of entries it can name before
// it reads any of them: the game-audio XML files (names alone decide them),
// then the music soundbanks (the XML decides them), the other soundbanks
// when a recording is still missing, and the music's recordings. Each step
// that reads (discovery.js, catalog.js, recordings.js) is a generator that
// yields what its next round will read, as
//
//   { whole: [names], heads: [names] }    entries read whole, and recordings
//                                         of which only the head is read
//
// and then reads them as it always has, through archive.read and
// archive.peek. A driver hears each round before it runs:
//
//   runRounds(steps, archive)        archive.gather(round), if it has one:
//                                    entries that lie together are read
//                                    together, when first asked for
//   runRoundsAsync(steps, archive)   archive.prefetch(round), if it has one:
//                                    a promise, the round's reads made now,
//                                    several at once; else as runRounds
//
// Either answers with a function that lets the reads go, called when the
// next round starts or the steps end. What a step makes of the bytes, in
// what order, and where it fails, are the same under both: a read that
// was not foreseen, or that could not be made ahead, is made when asked
// for, as it was before there were rounds.
export function runRounds(steps, archive) {
  let release;
  try {
    for (let round = steps.next(); ; round = steps.next()) {
      release?.();
      release = undefined;
      if (round.done) return round.value;
      release = archive.gather?.(round.value);
    }
  } finally {
    release?.();
  }
}

export async function runRoundsAsync(steps, archive) {
  let release;
  try {
    for (let round = steps.next(); ; round = steps.next()) {
      release?.();
      release = undefined;
      if (round.done) return round.value;
      release = archive.prefetch ? await archive.prefetch(round.value) : archive.gather?.(round.value);
    }
  } finally {
    release?.();
  }
}
