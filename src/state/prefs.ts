// Small preferences store over a Web Storage object (localStorage by default).
// Every call swallows storage errors, so private mode, disabled storage or a
// full quota simply mean "nothing remembered":
//   const p = prefs();               // or prefs(someStorage), prefs(null)
//   p.get(key, fallback)             // string, or fallback when unset/unreadable
//   p.set(key, value)                // stores String(value); false if it failed
//   p.getJSON(key, fallback)         // parsed value, or fallback (also on bad JSON)
//   p.setJSON(key, value)            // stores JSON.stringify(value); false if it failed
//   p.remove(key)

const globalStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function prefs(storage = globalStorage()) {
  const get = (key: string, fallback: string | null = null) => {
    try {
      return storage?.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const set = (key: string, value: unknown) => {
    try {
      if (!storage) return false;
      storage.setItem(key, String(value));
      return true;
    } catch {
      return false;
    }
  };
  return {
    get,
    set,
    getJSON(key: string, fallback: unknown = null) {
      const raw = get(key, null);
      if (raw == null) return fallback;
      try {
        return JSON.parse(raw) ?? fallback;
      } catch {
        return fallback;
      }
    },
    setJSON(key: string, value: unknown) {
      let raw;
      try {
        raw = JSON.stringify(value);
      } catch {
        return false;
      }
      return set(key, raw);
    },
    remove(key: string) {
      try {
        storage?.removeItem(key);
      } catch {}
    },
  };
}
