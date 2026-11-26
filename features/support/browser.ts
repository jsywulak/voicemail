import { After, Before } from "@cucumber/cucumber";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { VoicemailWorld } from "./world.ts";

declare module "./world.ts" {
  interface VoicemailWorld {
    browser?: Browser;
    context?: BrowserContext;
    page?: Page;
  }
}

export const BROWSER_ARGS = ["--autoplay-policy=no-user-gesture-required"];

/** A signed-in browser page for @browser scenarios (phone-sized, office timezone). */
export async function openPage(world: VoicemailWorld, extraArgs: string[] = []): Promise<Page> {
  world.browser ??= await chromium.launch({ args: [...BROWSER_ARGS, ...extraArgs] });
  world.context = await world.browser.newContext({
    viewport: { width: 412, height: 915 }, // a typical Android phone
    timezoneId: process.env.TIMEZONE ?? "America/New_York",
  });
  const [name, value] = (await world.authHeaders()).cookie.split(/=(.*)/s);
  await world.context.addCookies([{ name, value, url: world.baseUrl }]);
  world.page = await world.context.newPage();
  // Collected so a failing step can say what went wrong inside the page.
  world.vars.pageErrors = [];
  world.page.on("pageerror", (e) => world.vars.pageErrors.push(e.message));
  world.page.on("console", (m) => m.type() === "error" && world.vars.pageErrors.push(m.text()));
  return world.page;
}

Before({ tags: "@browser" }, function (this: VoicemailWorld) {
  this.vars.browser = true;
});

After(async function (this: VoicemailWorld) {
  await this.browser?.close();
});
