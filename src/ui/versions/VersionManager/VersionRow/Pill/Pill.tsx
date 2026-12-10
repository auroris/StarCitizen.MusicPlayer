// A row's tag: Open, Baseline, Audio, Index only.
export const Pill = ({ kind, text }: { kind: "open" | "baseline" | "audio" | "index"; text: string }) => <span class="vm-pill" data-kind={kind}>{text}</span>;
