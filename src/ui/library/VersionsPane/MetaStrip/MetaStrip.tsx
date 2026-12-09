// The strip over a tab's list: how many entries show, and an optional tag
// (the cue's one soundbank, or the version the other cues are matched to).
export function MetaStrip({ count, tag }: { count: string; tag?: string }) {
  return (
    <div class="vp-meta-strip">
      <span class="vp-count">{count}</span>
      {tag && <span class="vp-bank-tag">{tag}</span>}
    </div>
  );
}
