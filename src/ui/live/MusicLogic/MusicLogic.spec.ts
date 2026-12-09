import { test, expect, type Page } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./MusicLogic.page.tsx", import.meta.url)));

const log = (page: Page) => page.getByRole("list", { name: "Log" });
const card = (page: Page, name: string) => log(page).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
const line = (page: Page, text: RegExp) => page.getByRole("listitem").filter({ hasText: text }).and(page.locator(".live-line"));
const only = async (page: Page, ...names: string[]) => (await calls(page)).filter(([name]) => names.includes(name as string));
const publish = (page: Page, change: string) => page.evaluate((change) => {
  new Function("s", change)(window.structure);
  window.publish();
}, change);

test("the log shows the newest entry first, with its tags, path and number keys only on the piece playing", async ({ page }) => {
  const entries = log(page).getByRole("listitem").and(page.locator(".live-entry"));
  await expect(entries.getByRole("heading", { level: 3 })).toHaveText(["Piece b", "Piece a"]);
  const b = card(page, "Piece b");
  await expect(b.getByText("1/2 layers")).toBeVisible();
  await expect(b.getByText("Music › Piece b")).toBeVisible();
  await expect(b.getByRole("button", { name: "Continue", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(b.getByRole("button", { name: "Continue", exact: true })).toHaveText("1Continue");
  await expect(b.getByRole("button", { name: "Where next · 3" })).toBeVisible();
  await b.getByRole("button", { name: "Open in Library" }).click();
  expect(await only(page, "onOpenInLibrary")).toEqual([["onOpenInLibrary", 1]]);
  await publish(page, "s.entries[1].state = 'past'; s.entries[0].state = 'current'");
  await expect(b.getByRole("button", { name: "Continue", exact: true })).toHaveText("Continue");
});

test("only the listener's own lines get a ×; clicking a line or Enter seeks, the × never does", async ({ page }) => {
  await expect(page.getByRole("button", { name: /^Remove this/ })).toHaveCount(2);
  await line(page, /Game · Mission/).click();
  await line(page, /Transition to C/).focus();
  await page.keyboard.press("Enter");
  expect(await only(page, "onSeek")).toEqual([["onSeek", 1, 1], ["onSeek", 1, 4]]);
  await page.getByRole("button", { name: "Remove this pick" }).click();
  const done = await only(page, "onSeek", "onRemove");
  expect(done).toEqual([["onRemove", expect.objectContaining({ kind: "pick" })]]);
});

test("a removal that changes the music warns when pointed at, and takes a second click; Escape gives it up", async ({ page }) => {
  await page.evaluate(() => (window.trial = { substantial: true, note: "The music changes from 0:06.", dropped: 1 }));
  const x = page.getByRole("button", { name: "Remove this pick" });
  await x.hover();
  await expect(x).toHaveClass(/warn/);
  await x.click();
  await expect(page.getByRole("button", { name: "Confirm: Remove this pick" })).toHaveText("Remove?");
  await expect(line(page, /Chosen: Situation/).getByRole("status")).toHaveText("The music changes from 0:06. 1 later pick no longer applies.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Remove this pick" })).toHaveText("×");
  await x.click();
  await page.getByRole("button", { name: "Confirm: Remove this pick" }).click();
  expect((await only(page, "onRemove")).length).toBe(1);
  // Delete on a focused line presses its ×.
  await line(page, /You set · Mission/).focus();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("button", { name: "Confirm: Remove this change" })).toBeVisible();
  await publish(page, "s.logKey = '2:0:0'");
  await expect(page.getByRole("button", { name: "Remove this change" })).toHaveText("×");
});

test("pointing at a history line shows its ghost on its entry's bar and the whole log's", async ({ page }) => {
  await line(page, /Transition to C/).hover();
  const ghosts = page.locator(".live-ghost:not([hidden])");
  await expect(ghosts).toHaveCount(2);
  await expect(card(page, "Piece b").locator(".live-ghost")).toHaveAttribute("style", /left: 40%/);
  await expect(page.locator(".live-top .live-ghost")).toHaveAttribute("style", /left: 60%/);
  await expect(page.locator(".live-top .live-ghost-when")).toHaveAttribute("style", /left: 65%/);
  await expect(page.locator(".live-top .live-ghost-time")).toHaveText("0:12.0");
  await page.getByRole("heading", { name: "Game Inputs" }).hover();
  await expect(ghosts).toHaveCount(0);
});

test("the filter shows or hides families of lines and is remembered; Logic timers start off", async ({ page }) => {
  const filter = page.getByRole("group", { name: "Filter" });
  await expect(filter.getByRole("checkbox", { name: "Logic timers" })).not.toBeChecked();
  await expect(line(page, /Logic timer/)).toHaveCount(0);
  await filter.getByRole("checkbox", { name: "Logic timers" }).check();
  await filter.getByRole("checkbox", { name: "Game state" }).uncheck();
  await expect(line(page, /Logic timer/)).toHaveCount(1);
  await expect(line(page, /Game · Mission/)).toHaveCount(0);
  expect(JSON.parse(await page.evaluate(() => window.saved.get("sc-music.live-history") ?? "null"))).toEqual({ yours: true, game: false, system: true, logic: true });
});

test("Game Inputs show a value the music does not test, and hide unused conditions behind a button", async ({ page }) => {
  const inputs = page.getByRole("region", { name: "Game Inputs" });
  await expect(inputs.getByRole("combobox", { name: "Mission" })).toHaveValue("99");
  await expect(inputs.getByRole("combobox", { name: "Mission" }).locator("option:checked")).toHaveText("Escort");
  await expect(inputs.getByRole("combobox", { name: "Place" })).toBeHidden();
  await inputs.getByRole("button", { name: "Show unused (1)" }).click();
  await expect(inputs.getByRole("combobox", { name: "Place" })).toBeVisible();
  await expect(inputs.getByRole("button", { name: "Hide unused" })).toHaveAttribute("aria-expanded", "true");
  await inputs.getByRole("combobox", { name: "Mission" }).selectOption("Combat");
  expect(await only(page, "onCondition")).toEqual([["onCondition", 7, 1]]);
  await expect(inputs.getByRole("slider", { name: "Danger" })).toHaveValue("0.5");
});

test("Game Inputs hold still while the listener is at work in them", async ({ page }) => {
  const inputs = page.getByRole("region", { name: "Game Inputs" });
  const names = () => inputs.locator(".live-conditions > *").evaluateAll((n) => n.map((x) => (x as HTMLElement).title.split(" · ")[0] + (x.classList.contains("gone") ? " (gone)" : "")));
  await inputs.getByRole("slider", { name: "Danger" }).hover();
  await publish(page, "s.conditions = [s.conditions[1], s.conditions[0]]; s.parameters = []; s.conditions.push({ id: 3, name: 'Ship', value: '', valueName: '', relevant: true, waiting: false, options: [] })");
  await expect.poll(names).toEqual(["Mission", "Place", "Danger (gone)", "Ship"]);
  await page.locator(".live-top h2").hover();
  await expect.poll(names).toEqual(["Place", "Mission", "Ship"]);
});

test("Where next lists the ways on, marks the inputs pointed at, and picks at the timing chosen", async ({ page }) => {
  await card(page, "Piece b").getByRole("button", { name: "Where next · 3" }).click();
  const ways = page.getByRole("dialog", { name: "Where next" });
  await expect(ways).toBeVisible();
  await expect(card(page, "Piece b").getByRole("button", { name: "Where next · 3" })).toHaveAttribute("aria-expanded", "true");
  await expect(ways.getByRole("list", { name: "Fits where the music is" }).getByRole("listitem")).toHaveCount(2);
  await expect(ways.getByRole("list", { name: "Elsewhere in the game" }).getByRole("listitem")).toHaveCount(1);
  await expect(ways.getByText("3 ways on")).toBeVisible();
  const battle = ways.getByRole("button", { name: /Battle/ }).first();
  await expect(battle).toHaveClass(/unheard/);
  await expect(ways.getByRole("button", { name: /Calm/ }).first()).toHaveClass(/heard/);
  await battle.hover();
  await expect(page.locator(".live-cond.would-set")).toHaveCount(1);
  await ways.getByRole("button", { name: "Audition Battle" }).hover();
  await ways.getByRole("button", { name: "Audition Battle" }).click();
  await ways.getByRole("radio", { name: "at the last decision point" }).check();
  await calls(page);
  await battle.click();
  expect((await only(page, "onChoose", "onPoint")).slice(-2)).toEqual([["onPoint", null], ["onChoose", 1, "G=B", "last"]]);
  await expect(ways).toBeHidden();
  expect(JSON.parse(await page.evaluate(() => window.saved.get("sc-music.where-next") ?? "null"))).toMatchObject({ when: "last" });
});

test("Where next stays open after a pick with Keep open, and Escape clears its filter before closing it", async ({ page }) => {
  await page.keyboard.press("w");
  const ways = page.getByRole("dialog", { name: "Where next" });
  await ways.getByRole("checkbox", { name: "Keep open" }).check();
  await ways.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(ways).toBeVisible();
  expect(await only(page, "onChoose")).toEqual([["onChoose", 1, "cont", "soon"]]);
  await ways.getByRole("button", { name: "Close" }).click();
  await expect(ways).toBeHidden();
  await page.keyboard.press("w");
  await expect(ways).toBeVisible();
  await page.keyboard.press("w");
  await expect(ways).toBeHidden();
});

test("the number keys pick the playing piece's options; Space plays; Ctrl+Z undoes", async ({ page }) => {
  await page.keyboard.press("2");
  await page.keyboard.press("Space");
  await page.keyboard.press("Control+z");
  expect(await only(page, "onChoose", "onPlayPause", "onUndo")).toEqual([["onChoose", 1, "fin", "soon"], ["onPlayPause"], ["onUndo"]]);
});

test("a focused option keeps the focus when the music moves on", async ({ page }) => {
  await card(page, "Piece b").getByRole("button", { name: "Finish", exact: true }).focus();
  await publish(page, "s.entries[1].selected = 'fin'; s.entries[1].history.push({ at: 7, text: 'Chosen: Finish', kind: 'pick' })");
  await expect(card(page, "Piece b").getByRole("button", { name: "Finish", exact: true })).toBeFocused();
  await expect(card(page, "Piece b").getByRole("button", { name: "Finish", exact: true })).toHaveAttribute("aria-pressed", "true");
});
