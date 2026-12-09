// The ffmpeg command line for an export preset ("mp3-192", "vorbis-4", ...).
// A path means a recording file goes in; otherwise interleaved 48 kHz stereo
// float PCM does. Returns the full argument list, ending with the output name.
export function ffmpegArgs({ preset, path, channelCount, title }: { preset: string; path?: string; channelCount?: number; title: string }) {
  const input = path ? [] : ["-f", "f32le", "-ar", "48000", "-ac", "2"];
  const [kind, quality] = preset.split("-");
  const options: Record<string, [string, string, string]> = {
    mp3: ["libmp3lame", "mp3", "audio/mpeg"],
    vorbis: ["libvorbis", "ogg", "audio/ogg"],
    opus: ["opus", "ogg", "audio/ogg"],
  };
  const [codec, extension, mime] = options[kind];
  const output = "export." + extension;
  const args = [...input, "-i", "input", "-map", "0:a:0", "-c:a", codec];
  if (channelCount != null && (!Number.isInteger(channelCount) || channelCount < 1 || channelCount > 64))
    throw Error("Invalid recording channel count.");
  if (path && channelCount !== undefined && channelCount > 8) {
    const side = (start: number) =>
      Array.from(
        { length: Math.ceil((channelCount - start) / 2) },
        (_, i) => "c" + (start + 2 * i),
      ).join("+");
    args.push("-af", "pan=stereo|c0<" + side(0) + "|c1<" + side(1));
  }
  if (kind === "opus") args.push("-strict", "experimental", "-ar", "48000");
  if (path && (channelCount ?? 0) > 2) args.push("-ac", "2");
  if (quality)
    args.push(
      kind === "vorbis" ? "-q:a" : "-b:a",
      kind === "vorbis" ? quality : quality + "k",
    );
  if (kind === "mp3") {
    args.push("-id3v2_version", "3");
    if (title) args.push("-metadata", "title=" + title);
  }
  return { args: [...args, output], output, extension, mime };
}
