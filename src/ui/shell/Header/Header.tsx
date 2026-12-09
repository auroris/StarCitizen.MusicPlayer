// The header (connected): the brand, the view switch and the game version on
// the left; the status line and Manage versions on the right.
import { useAppState } from "../../app-context.ts";
import { Brand } from "./Brand/Brand.tsx";
import { ViewSwitch } from "./ViewSwitch/ViewSwitch.tsx";
import { BuildLabel } from "./BuildLabel/BuildLabel.tsx";
import { StatusLine } from "./StatusLine/StatusLine.tsx";
import { ManageVersionsButton } from "./ManageVersionsButton/ManageVersionsButton.tsx";

export function Header() {
  const { shell, status, catalog } = useAppState();
  const version = catalog.gameVersion.value;
  return (
    <>
      <div class="header-left">
        <Brand />
        <ViewSwitch live={shell.liveShown.value} onSwitch={shell.switchView.value} />
        <BuildLabel
          text={version && version + (catalog.audioAvailable.value ? "" : " · Index only")}
          onOpen={shell.openVersions.value} disabled={shell.busy.value}
        />
      </div>
      <div class="header-right">
        <StatusLine text={status.text.value} />
        <ManageVersionsButton onOpen={shell.openVersions.value} disabled={shell.busy.value} />
      </div>
    </>
  );
}
