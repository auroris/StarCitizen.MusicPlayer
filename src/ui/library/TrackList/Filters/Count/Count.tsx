// How many tracks the list shows.
export const Count = ({ count }: { count: number }) => <span id="count" role="status" aria-label="Track count">{count.toLocaleString()}</span>;
