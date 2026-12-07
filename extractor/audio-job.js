// One audio worker job: read or receive a recording, decode it unless it is
// passed through, then post the WAV (transferring its buffer) or write it to
// target. Any failure, including a failed post, is posted as an error reply.
export async function handleJob(
  { id, bytes, original, target, archive, entry, passthrough },
  { readRecording, readFile, writeFile, decode, encodeFlac, post },
) {
  try {
    const input = archive ? readRecording(archive, entry) : bytes ?? readFile(original);
    let wav;
    if (passthrough) wav = Uint8Array.from(input);
    else wav = await decode(input);
    if (!target) {
      post({ id, wav }, [wav.buffer]);
      return;
    }
    if (target.endsWith(".flac")) {
      writeFile(target, await encodeFlac(wav));
    } else writeFile(target, wav);
    post({ id });
  } catch (e) {
    post({
      id,
      error: (original ?? "WEM") + ": " + (e?.message ?? String(e)),
    });
  }
}
