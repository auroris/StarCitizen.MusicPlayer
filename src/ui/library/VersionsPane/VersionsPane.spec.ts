import { test, expect, type Page } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./VersionsPane.page.tsx", import.meta.url)));
const pane = (page: Page) => page.getByRole("complementary", { name: "Versions and shared cues" });
const rows = (page: Page) => pane(page).getByRole("radio");

test("the cue tab lists the versions, the open one checked, each with its bank where there are several", async ({ page }) => {
  await expect(pane(page).getByRole("tab", { name: "This cue 40" })).toHaveAttribute("aria-selected", "true");
  await expect(pane(page).getByText("40 versions")).toBeVisible();
  await expect(rows(page)).toHaveCount(40);
  await expect(pane(page).getByRole("radio", { name: /^#1 / })).toBeChecked();
  await expect(pane(page).locator(".var-row").first().locator(".vr-meta")).toHaveText("Pyro");
  await expect(pane(page).getByRole("combobox", { name: "Filter by soundbank" }).locator("option"))
    .toHaveText(["All banks (2)", "Nyx", "Pyro"]);
});

test("a filter narrows the list; Reset clears it and returns to the search", async ({ page }) => {
  await pane(page).getByRole("combobox", { name: "Filter by duration" }).selectOption("long");
  await expect(rows(page)).toHaveCount(1);
  await expect(pane(page).getByText("1 of 40")).toBeVisible();
  await pane(page).getByRole("button", { name: "Reset" }).click();
  await expect(rows(page)).toHaveCount(40);
  await expect(pane(page).getByRole("combobox", { name: "Filter by duration" })).toHaveValue("");
  await expect(pane(page).getByRole("searchbox", { name: "Filter versions" })).toBeFocused();
  await expect(pane(page).getByRole("button", { name: "Reset" })).toBeHidden();
});

test("Enter in the search jumps to a version by number, even one filtered out; with no match nothing happens", async ({ page }) => {
  await pane(page).getByRole("combobox", { name: "Filter by duration" }).selectOption("long");
  const search = pane(page).getByRole("searchbox", { name: "Filter versions" });
  await search.fill("7");
  await search.press("Enter");
  await search.fill("zzz");
  await expect(pane(page).getByText("No matching versions.")).toBeVisible();
  await search.press("Enter");
  expect(await calls(page)).toEqual([["select", "s7"]]);
});

test("Escape in a search with text clears it and goes no further", async ({ page }) => {
  await page.evaluate(() => window.addEventListener("keydown", (event) => event.key === "Escape" && window.calls.push(["page escape"])));
  const search = pane(page).getByRole("searchbox", { name: "Filter versions" });
  await search.fill("12");
  await expect(rows(page)).toHaveCount(1);
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(rows(page)).toHaveCount(40);
  await search.press("Escape");
  expect(await calls(page)).toEqual([["page escape"]]);
});

test("picking a version checks it, keeps the focus and keeps the list where it was", async ({ page }) => {
  const last = pane(page).getByRole("radio", { name: /^#40 / });
  await last.scrollIntoViewIfNeeded();
  const list = pane(page).locator(".vp-list");
  const top = await list.evaluate((node) => node.scrollTop);
  expect(top).toBeGreaterThan(0);
  await pane(page).getByText("#40", { exact: true }).click();
  await expect(last).toBeChecked();
  await expect(last).toBeFocused();
  expect(await list.evaluate((node) => node.scrollTop)).toBe(top);
  expect(await calls(page)).toEqual([["select", "s40"]]);
});

test("the other cues tab lists the cues sharing audio, filters them, and opens one", async ({ page }) => {
  await pane(page).getByRole("tab", { name: "Other cues 6" }).click();
  await expect(pane(page).getByText("6 cues")).toBeVisible();
  await expect(pane(page).getByText("for #1")).toBeVisible();
  await pane(page).getByText("Lorville Night").click();
  await pane(page).getByRole("button", { name: /^#3 / }).click();
  await pane(page).getByRole("button", { name: /^Nyx Calm/ }).click();
  expect(await calls(page)).toEqual([["open", "Lorville Night", "ln2"], ["open", "Nyx Calm", "Nyx Calm0"]]);
  const search = pane(page).getByRole("searchbox", { name: "Filter shared cues" });
  await search.fill("pyro");
  await expect(pane(page).getByText("1 of 6")).toBeVisible();
  await search.fill("nothing");
  await expect(pane(page).getByText("No matching cues.")).toBeVisible();
});

test("an open group of other cues stays open across a redraw, and the collapse button asks to close", async ({ page }) => {
  await pane(page).getByRole("tab", { name: "Other cues 6" }).click();
  await pane(page).getByText("Lorville Night").click();
  await pane(page).getByRole("searchbox", { name: "Filter shared cues" }).fill("lorville");
  await expect(pane(page).getByRole("button", { name: /^#2 / })).toBeVisible();
  await pane(page).getByRole("button", { name: "Collapse Versions panel" }).click();
  expect(await calls(page)).toEqual([["close"]]);
});
