import { test, expect } from "@playwright/test";
import { mount } from "../../../../../test/browser/component-page.js";

test("clicking a distant song keeps intervening pieces, and arrows choose from the focused song", async ({ page }) => {
  await mount(page, new URL("./Pathbuilder.page.tsx", import.meta.url));
  const window = page.getByRole("region", { name: "Pathbuilder" });
  await expect(window.getByRole("status").filter({ hasText: /^100%$/ })).toBeVisible();
  const relays = window.getByRole("button", { name: /^Relays/ });
  const escort = window.getByRole("button", { name: /^Escort/ });
  await expect(relays).toBeVisible();
  expect((await relays.boundingBox())!.height).toBeGreaterThan(56);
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
  await expect(window.getByRole("button", { name: /^Elsewhere/ })).toHaveCount(0);
  await window.getByRole("button", { name: "Fit", exact: true }).click();
  const readout = window.getByRole("status").filter({ hasText: /^\d+%$/ });
  const fit = await readout.textContent();
  await window.getByRole("button", { name: "Zoom in" }).click();
  await expect(readout).not.toHaveText(fit!);
  await window.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(readout).toHaveText(fit!);
});

test("Pathbuilder navigation selects one destination at a time", async ({ page }) => {
  await mount(page, new URL("./Pathbuilder.page.tsx", import.meta.url));
  const navigation = page.getByRole("radiogroup", { name: "Pathbuilder navigation" });
  const graph = navigation.getByRole("radio", { name: "Graph", exact: true });
  const chains = navigation.getByRole("radio", { name: "Chains", exact: true });
  const family = navigation.getByRole("radio", { name: "Mission", exact: true });
  await expect(graph).toBeChecked();
  await family.check();
  await expect(page.getByRole("textbox", { name: "Search" })).toHaveValue("Mission");
  await expect(page.getByRole("heading", { name: "Chains" })).toBeVisible();
  await chains.check();
  await expect(family).not.toBeChecked();
  await expect(page.getByRole("textbox", { name: "Search" })).toHaveValue("");
  await page.getByRole("radiogroup", { name: "Filter chains" }).getByRole("radio", { name: "Loops" }).check();
  await expect(page.getByText("No matching chains.")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Filter chains" }).getByRole("radio", { name: "With opening" }).check();
  await expect(page.getByRole("button", { name: /Mission/ })).toBeVisible();
  await graph.check();
  await expect(page.getByRole("button", { name: /^Arrival/ })).toBeVisible();
  await expect(navigation.getByRole("radio", { name: "", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Follow playback" })).toHaveCount(0);
});

test("clicking an unreachable song starts a fresh log on that song", async ({ page }) => {
  await mount(page, new URL("./Pathbuilder.page.tsx", import.meta.url));
  const relays = page.getByRole("button", { name: /^Relays/ });
  const arrival = page.getByRole("button", { name: /^Arrival/ });
  await expect(arrival).toHaveAttribute("aria-current", "true");
  await relays.press("Shift+Enter");
  await expect(arrival).toHaveCount(0);
  await relays.click();
  await expect(relays).toHaveAttribute("aria-current", "true");
  await page.getByRole("checkbox", { name: "Every way on" }).check();
  await expect(arrival).toHaveCount(0);
});
