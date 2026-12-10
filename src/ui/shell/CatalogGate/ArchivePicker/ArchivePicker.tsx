// The web player's way in: open a Star Citizen Data.p4k (the browser's own
// picker where it has one, else a file input), reopen the one opened last
// time where a click is needed for it, and a link to the project.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { ArchivePicker as Picker } from "../../../../../types/hosts.d.ts";
import { Button } from "../../../primitives/Button/Button.tsx";

export const REPOSITORY = "https://github.com/auroris/StarCitizen.MusicPlayer";

export function ArchivePicker({ picker }: { picker: Picker }) {
  const input = useRef<HTMLInputElement | null>(null);
  const choose = () => input.current?.click();
  // Manage versions' "Open Data.p4k…" goes through the same input.
  useLayoutEffect(() => {
    picker.setChooser(choose);
    return () => picker.setChooser(null);
  }, [picker]);
  const reopen = picker.reopenName.value;
  return (
    <>
      {reopen && <Button class="archive-picker" onClick={picker.reopen}>Reopen {reopen}</Button>}
      <input type="file" accept=".p4k" hidden ref={input} onChange={() => {
        const file = input.current?.files?.[0];
        if (input.current) input.current.value = "";
        if (file) picker.open(file);
      }} />
      <Button class="archive-picker" disabled={picker.busy.value} onClick={() => picker.pick(choose)}>
        Open a Star Citizen Data.p4k
      </Button>
      <a class="archive-link" href={REPOSITORY} target="_blank" rel="noopener noreferrer">View on GitHub</a>
    </>
  );
}
