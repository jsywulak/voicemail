import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import type { VoicemailWorld } from "../support/world.ts";
import { openPage } from "../support/browser.ts";

Given("the microphone is playing the {string} voicemail", function (this: VoicemailWorld, fixture: string) {
  this.vars.micArgs = [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${fileURLToPath(new URL(`../fixtures/${fixture}.wav`, import.meta.url))}`,
  ];
});

Given("the network will drop the first upload", function (this: VoicemailWorld) {
  this.vars.dropFirstUpload = true;
});

When("I open the recorder page", async function (this: VoicemailWorld) {
  const page = await openPage(this, this.vars.micArgs ?? []);
  this.vars.uploads = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/voicemails") this.vars.uploads++;
  });
  if (this.vars.dropFirstUpload) {
    let dropped = false;
    await page.route("**/api/voicemails", (route) => {
      if (route.request().method() === "POST" && !dropped) {
        dropped = true;
        return route.abort("internetdisconnected");
      }
      return route.continue();
    });
  }
  await page.goto(this.baseUrl + "/");
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
});

When("I record for {int} seconds", async function (this: VoicemailWorld, seconds: number) {
  const page = this.page!;
  await page.getByRole("button", { name: "Record" }).click();
  try {
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 15_000 });
  } catch (err) {
    const shown = await page.locator("#mic-error").textContent();
    throw new Error(`Recording didn't start. Page message: ${shown || "(none)"}. ` +
      `Page errors: ${JSON.stringify(this.vars.pageErrors)}\n${err}`);
  }
  await page.waitForTimeout(seconds * 1000);
  await page.getByRole("button", { name: "Stop" }).click();
});

Then("I can preview the recording", async function (this: VoicemailWorld) {
  const preview = this.page!.locator("audio#preview");
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((a: HTMLAudioElement) => a.duration), { timeout: 5000 })
    .toBeGreaterThan(1);
});

Then("the page says the voicemail was uploaded", async function (this: VoicemailWorld) {
  const status = this.page!.locator("#upload-status");
  await expect(status).toContainText("Uploaded", { timeout: 60_000 });
  const id = await status.getAttribute("data-id");
  assert.match(id ?? "", /^[0-9a-f-]{36}$/, `upload status has no voicemail id`);
  this.vars.id = id;
  this.createdIds.push(id!);
});

Then("the page says the upload failed", async function (this: VoicemailWorld) {
  await expect(this.page!.locator("#upload-status")).toContainText("Upload failed", { timeout: 30_000 });
});

Then("nothing was uploaded", function (this: VoicemailWorld) {
  assert.equal(this.vars.uploads, 0);
});

Then("the page is ready to record again", async function (this: VoicemailWorld) {
  await expect(this.page!.getByRole("button", { name: "Record" })).toBeEnabled();
  await expect(this.page!.locator("audio#preview")).toBeHidden();
});

Then("the stored recording is a {int} kHz mono {int}-bit WAV of about {int} seconds", async function (
  this: VoicemailWorld, khz: number, bits: number, seconds: number,
) {
  const res = await this.request("GET", `/api/voicemails/${this.vars.id}/audio`);
  assert.equal(res.status, 200);
  const b = res.body;
  assert.equal(b.toString("ascii", 0, 4), "RIFF");
  assert.equal(b.toString("ascii", 8, 12), "WAVE");
  assert.equal(b.readUInt16LE(20), 1, "not PCM");
  assert.equal(b.readUInt16LE(22), 1, "not mono");
  assert.equal(b.readUInt32LE(24), khz * 1000, "sample rate");
  assert.equal(b.readUInt16LE(34), bits, "bits per sample");
  const duration = b.readUInt32LE(40) / (khz * 1000 * (bits / 8));
  assert.ok(Math.abs(duration - seconds) < 1.5, `duration ${duration.toFixed(2)}s`);
});
