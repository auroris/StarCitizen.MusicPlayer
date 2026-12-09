// The Library's mixer and game state: levels, mute, solo, the master, the
// game-state controls and what they do to the layers, Reset, and the
// timeline's clips.
import { test, expect } from "@playwright/test";
import { openPlayer, select, main, settle, expectPlaying, expectNotPlaying, focusPage } from "./helpers.js";

const gain = (page, layer) => main(page).getByRole("slider", { name: layer + " gain" });
// The level a strip shows beside its fader, as "-6.0 dB".
const level = (page, layer) => gain(page, layer).locator("xpath=following::output[1]");

test.beforeEach(async ({ page }) => {
  await openPlayer(page);
  await select(page, "Calm");
});

test("a fader's arrows change its layer's level in half decibels", async ({ page }) => {
  await gain(page, "L1").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(gain(page, "L1")).toHaveValue("-1");
  await expect(level(page, "L1")).toHaveText("-1.0 dB");
  await page.keyboard.press("ArrowUp");
  await expect(level(page, "L1")).toHaveText("-0.5 dB");
});

test("a changed level can be set back by its readout", async ({ page }) => {
  await gain(page, "L1").focus();
  await page.keyboard.press("ArrowDown");
  await expect(level(page, "L1")).toHaveText("-0.5 dB");
  const reset = main(page).getByRole("button", { name: /^Click to reset to 0\.0 dB/ }).first();
  await reset.click();
  await expect(level(page, "L1")).toHaveText("0.0 dB");
});

test("a right-click on a fader sets it to 0 dB", async ({ page }) => {
  await gain(page, "Master").focus();
  await page.keyboard.press("ArrowDown");
  await expect(gain(page, "Master")).toHaveValue("-0.5");
  await gain(page, "Master").click({ button: "right" });
  await expect(gain(page, "Master")).toHaveValue("0");
});

test("mute and solo toggle and say so", async ({ page }) => {
  const mute = main(page).getByRole("button", { name: "L1 Mute" });
  const solo = main(page).getByRole("button", { name: "L2 Solo" });
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await solo.click();
  await expect(solo).toHaveAttribute("aria-pressed", "true");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await solo.click();
  await expect(solo).toHaveAttribute("aria-pressed", "false");
});

test("the game state sets the layers' levels", async ({ page }) => {
  const situation = main(page).getByRole("combobox", { name: "Situation" });
  const intensity = main(page).getByRole("slider", { name: "Intensity" });
  await expect(situation).toHaveValue(/./);
  await expect(main(page).getByText("1 of 2 layers silent at these values")).toBeVisible();
  // L2 follows Intensity: silent at 0.
  await expect(gain(page, "L2")).toHaveValue("-96");
  await intensity.fill("100");
  await expect(gain(page, "L2")).toHaveValue("0");
  await expect(main(page).getByText("1 of 2 layers silent at these values")).toBeHidden();
  // L1 is 6 dB down in Combat.
  await situation.selectOption({ label: "Combat" });
  await expect(gain(page, "L1")).toHaveValue("-6");
  await situation.selectOption({ label: "Calm" });
  await expect(gain(page, "L1")).toHaveValue("0");
});

test("Reset restores the starting game state and the original mix", async ({ page }) => {
  await main(page).getByRole("combobox", { name: "Situation" }).selectOption({ label: "Combat" });
  await main(page).getByRole("slider", { name: "Intensity" }).fill("100");
  await main(page).getByRole("button", { name: "L1 Mute" }).click();
  await gain(page, "Master").focus();
  await page.keyboard.press("ArrowDown");
  await main(page).getByRole("button", { name: "Reset", exact: true }).click();
  await expect(main(page).getByRole("combobox", { name: "Situation" })).toHaveValue(
    await main(page).getByRole("combobox", { name: "Situation" }).getByRole("option", { name: "Calm" }).getAttribute("value"));
  await expect(main(page).getByRole("slider", { name: "Intensity" })).toHaveValue("0");
  await expect(main(page).getByRole("button", { name: "L1 Mute" })).toHaveAttribute("aria-pressed", "false");
  await expect(gain(page, "Master")).toHaveValue("0");
  await expect(gain(page, "L2")).toHaveValue("-96");
});

test("a mix stays with its track and version", async ({ page }) => {
  await main(page).getByRole("button", { name: "L1 Mute" }).click();
  await select(page, "Combat");
  await expect(main(page).getByRole("button", { name: "L1 Mute" })).toHaveAttribute("aria-pressed", "false");
  await select(page, "Calm");
  await expect(main(page).getByRole("button", { name: "L1 Mute" })).toHaveAttribute("aria-pressed", "true");
});

test("changing the mix while playing keeps playing", async ({ page }) => {
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await main(page).getByRole("button", { name: "L1 Mute" }).click();
  await main(page).getByRole("slider", { name: "Intensity" }).fill("100");
  await main(page).getByRole("combobox", { name: "Situation" }).selectOption({ label: "Combat" });
  await expectPlaying(page);
});

test("the timeline folds away and back", async ({ page }) => {
  const toggle = main(page).getByRole("button", { name: /Timeline & Clips \(2 layers\)/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(main(page).getByRole("button", { name: "Audition 501" })).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(main(page).getByRole("button", { name: "Audition 501" })).toBeHidden();
  await toggle.click();
  await expect(main(page).getByRole("button", { name: "Audition 501" })).toBeVisible();
});

test("a clip can be auditioned alone, and Space or its button stops it", async ({ page }) => {
  const stopPart = main(page).getByRole("button", { name: "■ Stop part" });
  await main(page).getByRole("button", { name: "Audition 501" }).click();
  await expect(stopPart).toBeVisible();
  await focusPage(page);
  await page.keyboard.press("Space");
  await expectNotPlaying(page);
  await main(page).getByRole("button", { name: "Audition 502" }).click();
  await expect(stopPart).toBeVisible();
  await stopPart.click();
  await expectNotPlaying(page);
});

test("a clip's recording exports through the export dialog", async ({ page }) => {
  await main(page).getByRole("button", { name: "Download 501" }).click();
  const dialog = page.getByRole("dialog", { name: "Export..." });
  await expect(dialog).toBeVisible();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save file" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.wav$/);
});

test("the master meter's clip light is there", async ({ page }) => {
  await expect(main(page).getByText("CLIP", { exact: true })).toBeVisible();
});
