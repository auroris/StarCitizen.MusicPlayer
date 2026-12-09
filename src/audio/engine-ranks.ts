// Who claims audio from a shared Recordings store (src/audio/recordings.ts), and
// in what order the store decodes it: lower ranks first, a tie in the order
// claimed. Every Player names its own claim (Player.owner); the Library's
// player, Music Logic's player and each export share one store, so no two may
// claim under one name.
//
//   library    the Library's track, cued or playing (Player.cue, play, loop),
//              level with what Music Logic plays: the listener is hearing it
//   playing    the next seconds of what Music Logic's voices sound
//   standby    the other sub-tracks of their switch tracks, a few seconds on
//   hover      the piece the listener points at
//   next       what the music would go on to by itself
//   rest       the remainder of what Music Logic plays
//   rendering  an export of the Music Logic log: after all of live playback,
//              so it never gets ahead of what is about to sound
//   mix        an export of the Library's selection (downloads.ts), claimed
//              as the Library's own track is
export const RANK = { library: 0, playing: 0, standby: 0.5, hover: 2, next: 3, rest: 4, rendering: 5, mix: 0 };

// The owners MusicHost claims live playback's audio under, in the order
// MusicHost.forget() lets go of them. A render's own owner is not among them:
// forgetting what plays must not take an export's audio from under it.
export const LIVE = ["playing", "standby", "hover", "next", "rest"];
