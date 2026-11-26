import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { expect } from "playwright/test";
import type { VoicemailWorld } from "../support/world.ts";
import { eventually } from "../support/poll.ts";
import { makeWav } from "../support/wav.ts";
import { openPage } from "../support/browser.ts";

const row = (world: VoicemailWorld) => world.page!.locator(`[data-id="${world.vars.id}"]`);

async function processSilence(world: VoicemailWorld) {
  const res = await world.send("POST", "/api/voicemails", {
    body: new Uint8Array(makeWav(4, 16000, 0)),
    headers: { "content-type": "audio/wav" },
  });
  assert.equal(res.status, 201);
  world.createdIds.push(res.json.id);
  world.vars.id = res.json.id;
  world.vars.v = await eventually(`voicemail ${res.json.id} to be done`, 180, async () => {
    const list = await world.request("GET", "/api/voicemails");
    const v = (list.json.voicemails as any[]).find((x) => x.id === res.json.id);
    if (v?.status === "failed") throw new Error(`failed: ${v.error}`);
    return v?.status === "done" ? v : undefined;
  });
}

Given("{int} seconds of silence has been processed", async function (this: VoicemailWorld, _s: number) {
  await processSilence(this);
});

Given("another {int} seconds of silence has been processed", async function (this: VoicemailWorld, _s: number) {
  this.vars.firstId = this.vars.id;
  await processSilence(this);
});

async function positions(world: VoicemailWorld) {
  const list = await world.request("GET", "/api/voicemails");
  const ids = (list.json.voicemails as any[]).map((v) => v.id);
  return { first: ids.indexOf(world.vars.firstId), second: ids.indexOf(world.vars.id) };
}

Then("the second voicemail is listed above the first", async function (this: VoicemailWorld) {
  const { first, second } = await positions(this);
  assert.ok(first >= 0 && second >= 0, "voicemails missing from list");
  assert.ok(second < first, `expected the newer voicemail above (positions: newer ${second}, older ${first})`);
});

Then("the first voicemail is listed above the second", async function (this: VoicemailWorld) {
  const { first, second } = await positions(this);
  assert.ok(first >= 0 && second >= 0, "voicemails missing from list");
  assert.ok(first < second, `expected the urgent voicemail above (positions: urgent ${first}, newer ${second})`);
});

When("I open the list page", async function (this: VoicemailWorld) {
  const page = await openPage(this);
  await page.goto(this.baseUrl + "/list");
  await expect(page.getByRole("heading", { name: "Voicemails" })).toBeVisible();
});

Then("I see the voicemail's summary", async function (this: VoicemailWorld) {
  await expect(row(this)).toContainText(this.vars.v.summary);
});

Then("I see a tap-to-call link for its callback number", async function (this: VoicemailWorld) {
  const digits = this.vars.v.callback_number.replace(/ x.*/, "").replace(/\D/g, "");
  const link = row(this).locator(`a[href^="tel:"]`);
  await expect(link).toHaveAttribute("href", new RegExp(`^tel:\\+?1?${digits}`));
  await expect(link).toContainText(this.vars.v.callback_number);
});

Then("I see its caller name", async function (this: VoicemailWorld) {
  await expect(row(this)).toContainText(this.vars.v.caller_name);
});

Then("it shows the status {string}", async function (this: VoicemailWorld, status: string) {
  await expect(row(this).locator(".status")).toHaveText(status);
});

When("I press play on the voicemail", async function (this: VoicemailWorld) {
  await row(this).getByRole("button", { name: /play/i }).click();
});

Then("the recording plays", async function (this: VoicemailWorld) {
  const audio = row(this).locator("audio");
  await expect(audio).toHaveAttribute("src", `/api/voicemails/${this.vars.id}/audio`);
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(0.2);
  const duration = await audio.evaluate((a: HTMLAudioElement) => a.duration);
  assert.ok(Math.abs(duration - this.vars.v.duration_seconds) < 0.5, `audio duration ${duration}`);
});

Then("I see the transcript containing {string}", async function (this: VoicemailWorld, text: string) {
  await expect(row(this).locator(".transcript")).toContainText(text, { ignoreCase: true, timeout: 10_000 });
});

Then("I see the error mentioning {string}", async function (this: VoicemailWorld, text: string) {
  await expect(row(this).locator(".error")).toContainText(text);
});

When("I press Retry on the voicemail", async function (this: VoicemailWorld) {
  await row(this).getByRole("button", { name: "Retry" }).click();
});

Then("within {int} seconds the page shows the status {string}", async function (
  this: VoicemailWorld, seconds: number, status: string,
) {
  await expect(row(this).locator(".status")).toHaveText(status, { timeout: seconds * 1000 });
});

When("I delete the voicemail from the page, confirming the prompt", async function (this: VoicemailWorld) {
  this.page!.once("dialog", (d) => d.accept());
  await row(this).getByRole("button", { name: /play|details/i }).first().click();
  await row(this).getByRole("button", { name: "Delete" }).click();
});

Then("the voicemail is no longer on the page", async function (this: VoicemailWorld) {
  await expect(row(this)).toHaveCount(0);
});

When("I press {string}", async function (this: VoicemailWorld, name: string) {
  await this.page!.getByRole("button", { name }).click();
});

Then("I am on the login page", async function (this: VoicemailWorld) {
  await expect(this.page!).toHaveURL(/\/login/);
});
