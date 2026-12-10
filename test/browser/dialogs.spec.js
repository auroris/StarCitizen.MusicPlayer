// The dialogs: Manage versions and Export.
import { test, expect } from "./fixtures.js";
import { openPlayer, select, main, focusPage, expectNotPlaying, shownRecordings } from "./helpers.js";

const manager = (page) => page.getByRole("dialog", { name: "Manage versions" });
const exporter = (page) => page.getByRole("dialog", { name: "Export..." });

test.beforeEach(async ({ page }) => {
  await openPlayer(page);
});

test("Manage versions lists the version open, and closes", async ({ page }) => {
  // This case has one locally saved archive and no published versions.
  await page.route("**/snapshot-list.json", route => route.fulfill({ json: [] }));
  await page.getByRole("button", { name: "Manage versions" }).click();
  await expect(manager(page)).toBeVisible();
  await expect(manager(page).getByText("1 saved")).toBeVisible();
  const versions = manager(page).getByRole("radiogroup", { name: "Saved versions" });
  await expect(versions.getByRole("radio")).toHaveCount(1);
  await expect(versions.getByRole("radio").first()).toBeChecked();
  // The version open cannot be removed.
  await expect(versions.getByRole("button", { name: /^Remove / })).toBeDisabled();
  await manager(page).getByRole("button", { name: "Close" }).last().click();
  await expect(manager(page)).toBeHidden();
  await page.getByRole("button", { name: "Manage versions" }).click();
  await manager(page).getByRole("button", { name: "Close" }).first().click();
  await expect(manager(page)).toBeHidden();
  await page.getByRole("button", { name: "Manage versions" }).click();
  await page.keyboard.press("Escape");
  await expect(manager(page)).toBeHidden();
});

test("the build label opens Manage versions", async ({ page }) => {
  await page.getByRole("banner").getByRole("button", { name: /^Data\.p4k/ }).click();
  await expect(manager(page)).toBeVisible();
});

test("a saved version exports its index", async ({ page }) => {
  await page.getByRole("button", { name: "Manage versions" }).click();
  const download = page.waitForEvent("download");
  await manager(page).getByRole("button", { name: "Export" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json\.gz$/);
});

test("the Library's keys stay out of an open dialog", async ({ page }) => {
  await select(page, "Calm");
  await page.getByRole("button", { name: "Manage versions" }).click();
  await expect(manager(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(manager(page)).toBeHidden();
  await expect(main(page).getByRole("heading", { level: 2, name: "Calm" })).toBeVisible();
  expect(await shownRecordings(page)).toEqual([501, 502]);
  await expectNotPlaying(page);
});

test("Export track offers the formats and saves a WAV mix", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "↓ Export track" }).click();
  await expect(exporter(page)).toBeVisible();
  await expect(exporter(page).getByText("Calm - Variation 1")).toBeVisible();
  const format = exporter(page).getByRole("combobox", { name: "Format" });
  await expect(format.getByRole("option")).toHaveCount(8);
  await expect(format).toHaveValue(await format.getByRole("option", { name: "WAV mix · stereo" }).getAttribute("value"));
  const download = page.waitForEvent("download");
  await exporter(page).getByRole("button", { name: "Save file" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.wav$/);
  // Saving closes the dialog.
  await expect(exporter(page)).toBeHidden();
});

test("Export track's Close button closes it unsaved", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "↓ Export track" }).click();
  await exporter(page).getByRole("button", { name: "Close" }).click();
  await expect(exporter(page)).toBeHidden();
});

test("Export track's dialog closes with Escape and gives the focus back", async ({ page }) => {
  await select(page, "Calm");
  const open = main(page).getByRole("button", { name: "↓ Export track" });
  await open.click();
  await expect(exporter(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(exporter(page)).toBeHidden();
  await expect(open).toBeFocused();
});

test("Export track names the version chosen", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  await page.keyboard.press("ArrowRight");
  await main(page).getByRole("button", { name: "↓ Export track" }).click();
  await expect(exporter(page).getByText("Calm - Variation 2")).toBeVisible();
});
