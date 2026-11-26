import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";
import { makeWav } from "../support/wav.ts";
import { fixture, uploadOk, waitForStatus } from "../support/voicemails.ts";

When("I upload the {string} voicemail, forcing the {string} stage to fail", async function (
  this: VoicemailWorld, name: string, stage: string,
) {
  await uploadOk(this, fixture(name), { "x-test-fail-stage": stage });
});

Given("the {string} voicemail has failed at the {string} stage", async function (
  this: VoicemailWorld, name: string, stage: string,
) {
  await uploadOk(this, fixture(name), { "x-test-fail-stage": stage });
  await waitForStatus(this, "failed", 180);
});

When("I upload {int} seconds of silence", async function (this: VoicemailWorld, seconds: number) {
  await uploadOk(this, makeWav(seconds, 16000, 0));
});

When("I retry it from the {string} stage", async function (this: VoicemailWorld, stage: string) {
  await this.send("POST", `/api/voicemails/${this.vars.id}/retry?from=${encodeURIComponent(stage)}`);
});

When("I retry a voicemail that does not exist from the {string} stage", async function (this: VoicemailWorld, stage: string) {
  await this.send("POST", `/api/voicemails/00000000-0000-4000-8000-000000000000/retry?from=${stage}`);
});

Then("its error mentions {string}", function (this: VoicemailWorld, text: string) {
  assert.ok((this.vars.v.error ?? "").toLowerCase().includes(text.toLowerCase()), `error: ${this.vars.v.error}`);
});

Then("the voicemail has a transcript", async function (this: VoicemailWorld) {
  const res = await this.request("GET", `/api/voicemails/${this.vars.id}/transcript`);
  assert.equal(res.status, 200, `transcript endpoint returned ${res.status}`);
  assert.ok(res.text.trim().length > 0, "transcript is empty");
});

Then("the summary is {string}", function (this: VoicemailWorld, expected: string) {
  assert.equal(this.vars.v.summary, expected, `transcript: ${this.vars.transcript}`);
});
