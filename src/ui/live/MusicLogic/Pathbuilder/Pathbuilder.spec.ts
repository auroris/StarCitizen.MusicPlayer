import { test, expect } from "@playwright/test";
import { mount } from "../../../../../test/browser/component-page.js";

test("clicking a distant song keeps intervening pieces, and arrows choose from the focused song", async ({ page }) => {
  await mount(page, new URL("./Pathbuilder.page.tsx", import.meta.url));
  const window = page.getByRole("region", { name: "Pathbuilder" });
  await window.getByRole("button", { name: /^Arrival/ }).click();
  const relays = window.getByRole("button", { name: /^Relays/ });
  const escort = window.getByRole("button", { name: /^Escort/ });
  await escort.click();
  await expect(escort).toHaveAttribute("aria-pressed", "true");
  await expect(relays).toHaveAttribute("aria-pressed", "true");
  await escort.press("Escape");
  await expect(relays).toHaveAttribute("aria-pressed", "false");
  await escort.press("ArrowLeft");
  await expect(relays).toBeFocused();
  await relays.press("Enter");
  await expect(relays).toHaveAttribute("aria-pressed", "true");
  await expect(window.getByRole("button", { name: /^Elsewhere/ })).toHaveCount(0);
  await window.getByRole("checkbox", { name: "Every way on" }).check();
  await expect(window.getByRole("button", { name: /^Elsewhere/ })).toBeVisible();
  await window.getByRole("button", { name: "Fit", exact: true }).click();
  const readout = window.getByRole("status").filter({ hasText: /^\d+%$/ });
  const fit = await readout.textContent();
  await window.getByRole("button", { name: "Zoom in" }).click();
  await expect(readout).not.toHaveText(fit!);
  await window.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(readout).toHaveText(fit!);
});
