// Tab-list keys: which tab Home, End and the arrows move to from `index`
// among `count` tabs (the arrows wrap). null for any other key.
export function tabStep(key: string, index: number, count: number) {
  switch (key) {
    case "Home": return 0;
    case "End": return count - 1;
    case "ArrowLeft": return (index + count - 1) % count;
    case "ArrowRight": return (index + 1) % count;
    default: return null;
  }
}
