// A small tag beside a name: "3v", "New cue".
export const Badge = ({ text, title }: { text: string; title?: string }) => <span class="badge" title={title}>{text}</span>;
