// The game version the Library shows. Where the host manages versions it is
// also a button that opens Manage versions (`onOpen`), which does nothing
// while `disabled`.
export function BuildLabel({ text, onOpen, disabled = false }: { text: string; onOpen: (() => void) | null; disabled?: boolean }) {
  if (!onOpen) return <small id="build">{text}</small>;
  const open = () => disabled || onOpen();
  return (
    <small
      id="build" class="version-trigger" title="Manage versions" role="button" tabIndex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      }}
    >{text}</small>
  );
}
