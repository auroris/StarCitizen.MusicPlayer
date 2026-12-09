export class TransportPosition {
  position = 0;
  elapsed(current: { start: number; offset: number } | null | undefined, now = 0) {
    return current
      ? Math.max(0, now - current.start + current.offset)
      : this.position;
  }
  seek(seconds: number, playing: boolean, play: (at: number) => Promise<void>) {
    this.position = seconds;
    if (playing) return play(seconds);
  }
}
