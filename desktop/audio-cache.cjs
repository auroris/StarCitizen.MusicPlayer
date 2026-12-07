function createAudioCache(maxBytes) {
  const entries = new Map();
  let usedBytes = 0;
  return {
    get(key) {
      const bytes = entries.get(key);
      if (bytes !== undefined) {
        entries.delete(key);
        entries.set(key, bytes);
      }
      return bytes;
    },
    add(key, bytes) {
      if (entries.has(key) || bytes.length > maxBytes) return;
      while (usedBytes + bytes.length > maxBytes) {
        const [oldest, value] = entries.entries().next().value;
        entries.delete(oldest);
        usedBytes -= value.length;
      }
      entries.set(key, bytes);
      usedBytes += bytes.length;
    },
    clear() {
      entries.clear();
      usedBytes = 0;
    },
  };
}

module.exports = { createAudioCache };
