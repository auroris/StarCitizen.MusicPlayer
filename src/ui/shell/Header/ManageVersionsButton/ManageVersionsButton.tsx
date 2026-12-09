// Opens Manage versions, where the host has it.
export function ManageVersionsButton({ onOpen, disabled }: { onOpen: (() => void) | null; disabled: boolean }) {
  if (!onOpen) return null;
  return <button type="button" id="manage-versions" disabled={disabled} onClick={onOpen}>Manage versions</button>;
}
