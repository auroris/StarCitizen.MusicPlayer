// What a research export (--keep-research) reads beyond the music itself.
// The archive filter (cli-options.ts) and the gameplay search (export.ts)
// both use these, so the files read are the files searched.

// DataCore, the game's records, searched for music-related ones.
export const isDataCore = (p: string) => /game2\.dcb$/i.test(p);

// Gameplay scripts searched for music references. Paths compare without
// regard to case, as everywhere else in the extractor. GameAudio files are
// the audio project's own definitions, which discovery reads, not gameplay.
export const isGameplayScript = (p: string) =>
  /\.(xml|lua|soc)$/i.test(p) &&
  !/\/gameaudio\//i.test(p) &&
  /\/subsumption\/|\/mission|\/music|\/scripts\//i.test(p);
