// Opens Manage versions, where the host has it.
import { Button } from "../../../primitives/Button/Button.tsx";
import * as styles from "./ManageVersionsButton.module.css";

export function ManageVersionsButton({ onOpen, disabled }: { onOpen: (() => void) | null; disabled: boolean }) {
  if (!onOpen) return null;
  return <Button class={styles.root} disabled={disabled} onClick={onOpen}>Manage versions</Button>;
}
