export class TransportPosition {
  position = 0;
  elapsed(current, now) {
    return current
      ? Math.max(0, now - current.start + current.offset)
      : this.position;
  }
  seek(seconds, playing, play) {
    this.position = seconds;
    if (playing) return play(seconds);
  }
}
