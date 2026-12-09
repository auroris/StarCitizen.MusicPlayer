import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./CatalogGate.page.tsx", import.meta.url)));

test("waiting for an archive, it offers to open one, or to reopen the last; the input takes a file", async ({ page }) => {
  await expect(page.getByRole("link", { name: "View on GitHub" })).toBeVisible();
  await page.getByRole("button", { name: "Reopen Data.p4k" }).click();
  await expect(page.getByRole("button", { name: "Reopen Data.p4k" })).toHaveCount(0);
  await page.locator("input[type=file]").setInputFiles({ name: "Data.p4k", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  expect(await calls(page)).toEqual([["chooser", true], ["reopen"], ["open", "Data.p4k"]]);
  await page.evaluate(() => (window.busy.value = true));
  await expect(page.getByRole("button", { name: "Open a Star Citizen Data.p4k" })).toBeDisabled();
});

test("the index card shows while an index is made, with its stage", async ({ page }) => {
  await expect(page.getByRole("progressbar")).toBeHidden();
  await page.evaluate(() => window.state.catalog.index.begin("Opening Data.p4k", "Reading archive directory…"));
  await expect(page.getByText("Opening Data.p4k")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Reading archive directory…");
  await page.evaluate(() => window.state.catalog.index.step({ step: "scan", done: 1, total: 2 }, "Finding music references"));
  await expect(page.getByRole("status")).toHaveText("Finding music references");
  await expect.poll(() => page.getByRole("progressbar").evaluate((bar: HTMLProgressElement) => bar.value)).toBeGreaterThan(0);
  await page.evaluate(() => window.state.catalog.index.end());
  await expect(page.getByRole("progressbar")).toBeHidden();
});

test("once picked the Library shows; where no library loads, Manage versions is offered", async ({ page }) => {
  await page.evaluate(() => window.state.catalog.picked());
  await expect(page.getByText("The Library")).toBeVisible();
  expect(await calls(page)).toEqual([["chooser", true], ["chooser", false]]);
  await page.evaluate(() => {
    window.state.shell.openVersions.value = () => window.calls.push(["manage"]);
    window.state.catalog.failed("No install found.");
  });
  await expect(page.getByRole("heading", { name: "No music library loaded" })).toBeVisible();
  await expect(page.getByText("No install found.")).toBeVisible();
  await page.getByRole("button", { name: "Manage versions" }).click();
  expect(await calls(page)).toEqual([["manage"]]);
});
