// Where versions are managed and no library loaded: why, and the way to
// Manage versions.
import { EmptyState } from "../../../primitives/EmptyState/EmptyState.tsx";
import { Button } from "../../../primitives/Button/Button.tsx";

export function NoLibrary({ error, onManage }: { error: string; onManage: () => void }) {
  return (
    <EmptyState heading="No music library loaded"
      text={error || "Add a Star Citizen installation or import a music index to begin."}>
      <Button variant="primary" onClick={onManage}>Manage versions</Button>
    </EmptyState>
  );
}
