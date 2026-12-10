import { test, expect, type Page } from "@playwright/test";
import { mount } from "../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./HeldList.page.tsx", import.meta.url)));

const rows = (page: Page) => page.getByRole("list", { name: "Held" }).locator("li");
const order = (page: Page) => rows(page).evaluateAll((li) => li.map((x) => (x as HTMLElement).dataset.key + (x.hasAttribute("data-gone") ? " gone" : "")));
const setItems = (page: Page, ids: string[]) => page.evaluate((ids) => window.setItems(ids), ids);
const away = (page: Page) => page.getByRole("button", { name: "Elsewhere" }).hover();

test("a list nobody is using follows its items at once", async ({ page }) => {
  await setItems(page, ["c", "a", "d"]);
  await expect.poll(() => order(page)).toEqual(["c", "a", "d"]);
  await expect(rows(page).first()).toHaveText(/C!/);
});

test("under the pointer, rows hold their places; new ones go last and those that went stay, gone, until it leaves", async ({ page }) => {
  await page.getByRole("button", { name: "Go b" }).hover();
  await page.evaluate(() => ((document.querySelector('[data-key="b"]') as HTMLElement & { mark?: boolean }).mark = true));
  await setItems(page, ["d", "c", "b"]);
  await expect.poll(() => order(page)).toEqual(["a gone", "b", "c", "d"]);
  await expect(rows(page).nth(1)).toHaveText(/B!/, { useInnerText: true });
  expect(await page.evaluate(() => (document.querySelector('[data-key="b"]') as HTMLElement & { mark?: boolean }).mark), "the row under the pointer is the same node").toBe(true);
  await away(page);
  await expect.poll(() => order(page)).toEqual(["d", "c", "b"]);
});

test("a pressed pointer holds the list until it is let go, even outside it", async ({ page }) => {
  await page.getByRole("button", { name: "Go a" }).hover();
  await page.mouse.down();
  await away(page);
  await setItems(page, ["b", "a"]);
  await expect.poll(() => order(page)).toEqual(["a", "b", "c gone"]);
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(["b", "a"]);
});

test("a key pressed in the list holds it a moment", async ({ page }) => {
  await away(page);
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1000));
  await page.getByRole("button", { name: "Go c" }).focus();
  await page.keyboard.press("Shift");
  await setItems(page, ["c", "b", "a"]);
  await expect.poll(() => order(page)).toEqual(["a", "b", "c"]);
  await page.clock.runFor(301);
  await expect.poll(() => order(page)).toEqual(["c", "b", "a"]);
});

test("an open select holds the list until it is chosen from or left", async ({ page }) => {
  const select = page.getByRole("combobox", { name: "Choice a" });
  // Opened by a press, then the pointer goes: the select is still open.
  await select.dispatchEvent("pointerdown");
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointerup")));
  await setItems(page, ["b", "a"]);
  await expect.poll(() => order(page)).toEqual(["a", "b", "c gone"]);
  await select.selectOption("two");
  await expect.poll(() => order(page)).toEqual(["b", "a"]);
});
