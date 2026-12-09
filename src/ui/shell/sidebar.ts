// The Library's sidebar: width set by dragging (or arrow keys on) the
// divider, collapse/expand, both remembered in prefs.
const WIDTH_KEY = "sc-music-sidebar-width";
const COLLAPSED_KEY = "sc-music-sidebar-collapsed";
export const SIDEBAR_MIN = 160;

// The widest the sidebar may be: room is kept for the versions pane and 360px
// of detail, but never below the minimum.
export const sidebarMax = (workspaceWidth: number, versionsWidth: number) =>
  Math.max(SIDEBAR_MIN, workspaceWidth - versionsWidth - 360);

export const clampSidebar = (width: number, workspaceWidth: number, versionsWidth: number) =>
  Math.min(sidebarMax(workspaceWidth, versionsWidth), Math.max(SIDEBAR_MIN, width));

// Wires the sidebar's elements; returns { setCollapsed(next) } where next is
// a boolean, or anything else to toggle.
export function createSidebar({ workspace, sidebar, collapseBtn, divider, versions, prefs, ResizeObserver }: {
  workspace: HTMLElement; sidebar: HTMLElement; collapseBtn?: HTMLElement | null; divider: HTMLElement; versions: HTMLElement;
  prefs: ReturnType<typeof import("../../state/prefs.ts").prefs>; ResizeObserver: typeof globalThis.ResizeObserver;
}) {
  const maxWidth = () => sidebarMax(workspace.clientWidth, versions.offsetWidth);
  const resize = (width: number) => {
    workspace.style.setProperty(
      "--sidebar-width",
      clampSidebar(width, workspace.clientWidth, versions.offsetWidth) + "px",
    );
  };
  const saveWidth = () => {
    prefs.set(WIDTH_KEY, String(sidebar.offsetWidth));
  };
  const saved = Number(prefs.get(WIDTH_KEY));
  if (Number.isFinite(saved) && saved >= SIDEBAR_MIN)
    workspace.style.setProperty("--sidebar-width", saved + "px");
  divider.setAttribute("aria-valuemin", String(SIDEBAR_MIN));
  const observer = new ResizeObserver(() => {
    divider.setAttribute("aria-valuemax", String(maxWidth()));
    divider.setAttribute("aria-valuenow", String(sidebar.offsetWidth));
  });
  for (const element of [workspace, sidebar, versions]) observer.observe(element);
  let grabOffset = 0;
  divider.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    grabOffset = event.clientX - sidebar.offsetWidth;
    divider.setPointerCapture(event.pointerId);
    event.preventDefault();
    divider.focus();
  };
  divider.onpointermove = (event) => {
    if (divider.hasPointerCapture(event.pointerId)) resize(event.clientX - grabOffset);
  };
  divider.onlostpointercapture = saveWidth;
  divider.onkeydown = (event) => {
    if (event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    resize(sidebar.offsetWidth + (event.key === "ArrowRight" ? 16 : -16));
    saveWidth();
  };
  const apply = (collapsed: boolean) => {
    workspace.classList.toggle("sidebar-collapsed", collapsed);
    if (sidebar) sidebar.inert = collapsed;
  };
  let collapsed = prefs.get(COLLAPSED_KEY) === "1";
  apply(collapsed);

  const setCollapsed = (next?: boolean) => {
    collapsed = typeof next === "boolean" ? next : !collapsed;
    prefs.set(COLLAPSED_KEY, collapsed ? "1" : "0");
    apply(collapsed);
  };
  if (collapseBtn) collapseBtn.onclick = () => setCollapsed(true);
  return { setCollapsed };
}
