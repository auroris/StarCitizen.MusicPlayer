// A row's tag: Open, Baseline, Audio, Index only.
export const Pill = ({ kind, text }: { kind: string; text: string }) => <span class={"vm-pill vm-pill-" + kind}>{text}</span>;
