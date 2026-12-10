import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./GameState.page.tsx", import.meta.url)));

test("a state is picked from its group, None clears it", async ({ page }) => {
  const group = page.getByRole("combobox", { name: "Combat_State" });
  await expect(group.locator("option")).toHaveText(["None", "Calm", "Combat"]);
  await expect(group).toHaveValue("101");
  await group.selectOption("Combat");
  await group.selectOption("None");
  expect(await calls(page)).toEqual([
    ["change", { groups: { 100: 102 }, parameters: { 200: 50 } }],
    ["change", { groups: {}, parameters: { 200: 50 } }],
  ]);
});

test("a parameter's knob is the value set while its rail shows where the music is", async ({ page }) => {
  const knob = page.getByRole("slider", { name: "Danger" });
  await page.evaluate(() => { window.actual = 30; window.frameClock.wake(); });
  await expect(knob).toHaveValue("50");
  await expect(knob).toHaveAttribute("style", /background-size: 30% 3px, 100% 3px/);
  await knob.focus();
  await page.keyboard.press("End");
  await expect(knob).toHaveValue("100");
  expect((await calls(page)).at(-1)).toEqual(["change", { groups: { 100: 101 }, parameters: { 200: 100 } }]);
});

test("Reset hands back a copy of the starting state; the note hides once the mix is the listener's", async ({ page }) => {
  await page.getByRole("button", { name: "Reset" }).click();
  expect(await calls(page)).toEqual([["reset", { groups: { 100: 102 }, parameters: {} }]]);
  await expect(page.getByRole("combobox", { name: "Combat_State" })).toHaveValue("102");
  const note = page.getByLabel("Layer audibility");
  await page.evaluate(() => (window.custom.value = true));
  await expect(note).toBeHidden();
});

test("Play in Music Logic shows only while Music Logic can start the music from this state", async ({ page }) => {
  const play = page.getByRole("button", { name: "Play in Music Logic" });
  await play.click();
  expect(await calls(page)).toEqual([["play"]]);
  await page.evaluate(() => (window.canPlay.value = false));
  await expect(play).toBeHidden();
});
