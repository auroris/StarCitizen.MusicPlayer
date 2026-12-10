// The flows' `test`: Playwright's, with the page's console errors and
// uncaught exceptions printed when a test fails, so that a failure in CI says
// what the page said.
import { test as base, expect } from "@playwright/test";

export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    const said = [];
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type())) said.push(`console.${message.type()}: ${message.text()}`);
    });
    page.on("pageerror", (error) => said.push(`uncaught: ${error.stack ?? error.message}`));
    await use(page);
    if (testInfo.status === testInfo.expectedStatus) return;
    // Where the page was, and how far it had got.
    const where = await Promise.race([
      page.evaluate(() => {
        const text = (selector) => document.querySelector(selector)?.textContent?.trim().slice(0, 200) ?? "none";
        return `${location.href}, ${document.readyState}; status: ${text("header [role=status]")}; track list: ${text("[aria-label='Track list']")}; desk: ${text("[aria-label='Track details']")}`;
      }),
      new Promise((resolve) => setTimeout(resolve, 5000, `${page.url()}, not answering`)),
    ]).catch((error) => `${page.url()}, not readable: ${error.message}`);
    said.push(`at ${where}`);
    console.log(`\n[${testInfo.project.name}] ${testInfo.title}: the page said\n  ` + said.join("\n  "));
  },
});
export { expect };
