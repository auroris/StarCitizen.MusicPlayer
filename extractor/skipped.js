// What an index leaves out without failing, counted by kind and reason, so a
// run can say what is missing rather than report a quiet success. Each row is
// { kind, reason, count, first }: `first` names the first file or recording
// skipped for that reason.
export function skipLog() {
  const rows = new Map();
  return {
    add(kind, name, error) {
      const reason = error?.message ?? String(error);
      const key = kind + "\0" + reason;
      if (!rows.has(key)) rows.set(key, { kind, reason, count: 0, first: name });
      rows.get(key).count++;
    },
    rows: () => [...rows.values()],
  };
}
