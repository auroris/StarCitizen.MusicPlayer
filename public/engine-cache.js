// A Map that keeps its most recently used entries within `limit` bytes,
// oldest first; `sizeOf(value)` gives an entry's size. The Player keeps
// decoded audio in one (32-bit float PCM by default).
export class ByteLRU extends Map {
  constructor(limit = 300 * 1024 * 1024, sizeOf = (b) => b.length * b.numberOfChannels * 4) {
    super();
    this.limit = limit;
    this.sizeOf = sizeOf;
    this.bytes = 0;
  }
  // The value for `key`, now the most recently used; undefined when absent.
  touch(key) {
    const hit = this.get(key);
    if (hit) {
      this.delete(key);
      this.set(key, hit);
    }
    return hit;
  }
  // Keeps `value` unless it alone exceeds the limit or `key` is held already,
  // dropping the least recently used entries to make room.
  add(key, value) {
    const bytes = this.sizeOf(value);
    if (bytes <= this.limit && !this.has(key)) {
      while (this.bytes + bytes > this.limit && this.size) {
        const [oldestKey, oldest] = this.entries().next().value;
        this.bytes -= this.sizeOf(oldest);
        this.delete(oldestKey);
      }
      this.set(key, value);
      this.bytes += bytes;
    }
    return value;
  }
}
