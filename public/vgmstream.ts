// The one place that holds vgmstream. It decodes a recording, whole or a
// piece of it, and does not care where the bytes come from. Every source
// hands it the same thing, a recording to read:
//
//   { size, read(start, length) }   `size` bytes long; read() gives the
//                                   bytes asked for, or a promise of them
//
// The game's archive on disk (the desktop app), the archive file the listener
// picked (the web player) and a file on a web server (an exported catalog)
// all look like that; see recordingReader in extractor/archive-entry.ts and
// http-recording.ts.
//
// `runtime()` gives a fresh vgmstream runtime ({ FS, callMain }) each call:
// one decodes one recording and is dropped, as a runtime does not last
// through many. How one is made is all that differs between Node and a
// browser worker.
import type { Recording } from "./wem-pieces.ts";
export interface DecoderRuntime {
  FS: { writeFile(path: string, bytes: Uint8Array): void; readFile(path: string): Uint8Array<ArrayBuffer> };
  callMain(args: string[]): number;
}

import { decodePiece, layoutMemo } from "./wem-pieces.ts";

export function vgmstream(runtime: () => DecoderRuntime) {
  const layoutOf = layoutMemo();
  // A recording's bytes → its 16-bit WAV.
  function whole(wem: Uint8Array) {
    const { FS, callMain } = runtime();
    FS.writeFile("source.wem", wem);
    if (callMain(["-i", "-o", "decoded.wav", "source.wem"])) throw Error("vgmstream could not decode the recording");
    return FS.readFile("decoded.wav");
  }
  const all = async (recording: Recording) => recording.read(0, recording.size);
  return {
    // What a request for a recording is answered with. With `want` ({ from,
    // frames }): { wav, piece } for those frames, a 16-bit WAV and where they
    // are ({ start, frames, total }). Without, or when the recording cannot
    // be cut: { wav } for all of it. A recording a browser plays as it is
    // (`encoded`: Ogg) is passed on undecoded. `key` names the recording, so
    // that what was learned of its layout serves its next piece.
    async decode(key: string, recording: Recording, want?: { from: number; frames: number } | null, encoded = false): Promise<{ wav: Uint8Array<ArrayBuffer>; piece?: { start: number; frames: number; total: number } }> {
      if (encoded) return { wav: new Uint8Array(await all(recording)) };
      const cut = want && (await decodePiece(recording, want.from, want.frames, whole, await layoutOf(key, recording)));
      return cut ?? { wav: whole(await all(recording)) };
    },
  };
}
