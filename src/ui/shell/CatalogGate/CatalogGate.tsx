// What the desk shows until there is music, from the catalog store's status
// and what the host can do: the index card while an index is being made;
// in the detail panel, the archive picker while the web player waits for an archive,
// the way to Manage versions where no library loaded, else `children` (the
// Library's detail panel).
import type { ComponentChildren } from "preact";
import { useAppState } from "../../app-context.ts";
import { IndexCard } from "./IndexCard/IndexCard.tsx";
import { ArchivePicker } from "./ArchivePicker/ArchivePicker.tsx";
import { NoLibrary } from "./NoLibrary/NoLibrary.tsx";
import * as styles from "./CatalogGate.module.css";

export function CatalogGate({ children }: { children: ComponentChildren }) {
  const { catalog, host, shell } = useAppState();
  const status = catalog.status.value, manage = shell.openVersions.value;
  const picking = status === "needs-archive" && Boolean(host.pickArchive);
  const indexing = Boolean(catalog.indexing.value);
  return (
    <section class={styles.root} data-picking={picking ? "" : undefined} data-indexing={indexing ? "" : undefined}>
      <IndexCard />
      <div class={styles.detail} hidden={indexing} role="region" aria-label="Track details">
        {picking && host.pickArchive ? <ArchivePicker picker={host.pickArchive} />
          : status === "error" && host.versions && manage ? <NoLibrary error={catalog.error.value} onManage={manage} />
          : children}
      </div>
    </section>
  );
}
