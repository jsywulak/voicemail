import { When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";
import { eventually } from "../support/poll.ts";
import { fixture, listEntry, uploadOk } from "../support/voicemails.ts";

When("I upload the {string} voicemail", async function (this: VoicemailWorld, name: string) {
  await uploadOk(this, fixture(name));
});

Then("within {int} seconds the voicemail has a transcript", async function (this: VoicemailWorld, seconds: number) {
  this.vars.transcript = await eventually(`a transcript for ${this.vars.id}`, seconds, async () => {
    const res = await this.request("GET", `/api/voicemails/${this.vars.id}/transcript`);
    if (res.status === 200) return res.text;
    if (res.status !== 404) throw new Error(`transcript endpoint returned ${res.status}: ${res.text}`);
  });
});

Then("the transcript mentions {string}", function (this: VoicemailWorld, phrase: string) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ");
  assert.ok(norm(this.vars.transcript).includes(norm(phrase)), `transcript: ${this.vars.transcript}`);
});

Then("the voicemail's status is no longer {string}", async function (this: VoicemailWorld, status: string) {
  const v = await listEntry(this, this.vars.id);
  assert.ok(v, "voicemail missing from list");
  assert.notEqual(v.status, status);
  assert.notEqual(v.status, "failed", `voicemail failed: ${v.error}`);
});

When("I fetch the transcript of a voicemail that does not exist", async function (this: VoicemailWorld) {
  await this.send("GET", "/api/voicemails/00000000-0000-4000-8000-000000000000/transcript");
});
