// One audio worker job: open the recording where the archive has it and have
// the decoder answer for it, posting the WAV with its buffer transferred. A
// job with `piece` ({ from, frames }) wants only those frames: it is answered
// with { wav, piece } saying where they are, or with the whole recording when
// that cannot be cut. A `passthrough` recording is posted as it is. Any
// failure, including a failed post, is posted as an error reply.
//
// open(archive, entry) gives the recording to read ({ size, read, close });
// decoder() the decoder (public/vgmstream.js).
export async function handleJob({ id, archive, entry, passthrough, piece }, { open, decoder, post }) {
  let recording;
  try {
    recording = open(archive, entry);
    const key = [archive, entry.offset, entry.start].join("|");
    const result = await (await decoder()).decode(key, recording, piece, passthrough);
    post({ id, ...result }, [result.wav.buffer]);
  } catch (e) {
    post({ id, error: "WEM: " + (e?.message ?? String(e)) });
  } finally {
    recording?.close?.();
  }
}
