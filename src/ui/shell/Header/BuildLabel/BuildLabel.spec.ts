import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../../test/browser/component-page.js";

test("the game version opens Manage versions by click or key, unless busy, and is plain text where there is none", async ({ page }) => {
  await mount(page, new URL("./BuildLabel.page.tsx", import.meta.url));
  const label = page.getByRole("button", { name: "LIVE / 4.1" });
  await label.click();
  await label.press("Enter");
  await label.press(" ");
  const busy = page.getByRole("button", { name: "PTU / 4.2" });
  await expect(busy).toBeDisabled();
  await expect(busy).toHaveAttribute("tabindex", "-1");
  await busy.click({ force: true });
  expect(await calls(page)).toEqual([["open"], ["open"], ["open"]]);
  await expect(page.getByText("Data.p4k")).not.toHaveAttribute("role", "button");
});
