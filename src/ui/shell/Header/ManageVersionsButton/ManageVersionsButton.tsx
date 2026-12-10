// Opens Manage versions, where the host has it.
import { Button } from "../../../primitives/Button/Button.tsx";

export function ManageVersionsButton({ onOpen, disabled }: { onOpen: (() => void) | null; disabled: boolean }) {
  if (!onOpen) return null;
  return <Button id="manage-versions" disabled={disabled} onClick={onOpen}>Manage versions</Button>;
}
