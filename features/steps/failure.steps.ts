import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { VoicemailWorld } from "../support/world.ts";
import { eventually } from "../support/poll.ts";
import { makeWav } from "../support/wav.ts";

async function uploadForcingFailure(world: VoicemailWorld, fixture: string, stage: string) {
  const body = readFileSync(new URL(`../fixtures/${fixture}.wav`, import.meta.url));
  const res = await world.send("POST", "/api/voicemails", {
    body: new Uint8Array(body),
    headers: { "content-type": "audio/wav", "x-test-fail-stage": stage },
  });
  assert.equal(res.status, 201, `upload failed: ${res.status} ${res.text}`);
  world.createdIds.push(res.json.id);
  world.vars.id = res.json.id;
}

async function waitForFailed(world: VoicemailWorld, seconds: number) {
  world.vars.v = await eventually(`voicemail ${world.vars.id} to fail`, seconds, async () => {
    const res = await world.request("GET", "/api/voicemails");
    const v = (res.json.voicemails as any[]).find((x) => x.id === world.vars.id);
    return v?.status === "failed" ? v : undefined;
  });
}

When("I upload the {string} voicemail, forcing the {string} stage to fail", async function (
  this: VoicemailWorld, fixture: string, stage: string,
) {
  await uploadForcingFailure(this, fixture, stage);
});

Given("the {string} voicemail has failed at the {string} stage", async function (
  this: VoicemailWorld, fixture: string, stage: string,
) {
  await uploadForcingFailure(this, fixture, stage);
  await waitForFailed(this, 180);
});

When("I upload {int} seconds of silence", async function (this: VoicemailWorld, seconds: number) {
  const body = makeWav(seconds, 16000, 0);
  const res = await this.send("POST", "/api/voicemails", {
    body: new Uint8Array(body),
    headers: { "content-type": "audio/wav" },
  });
  assert.equal(res.status, 201);
  this.createdIds.push(res.json.id);
  this.vars.id = res.json.id;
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
