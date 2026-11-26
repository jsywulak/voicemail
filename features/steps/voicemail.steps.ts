import { When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";
import { makeWav } from "../support/wav.ts";

const STATUSES = ["uploaded", "transcribing", "summarizing", "done", "failed"];

async function upload(world: VoicemailWorld, body: Buffer, contentType = "audio/wav") {
  const res = await world.send("POST", "/api/voicemails", {
    body: new Uint8Array(body),
    headers: { "content-type": contentType },
  });
  if (res.status === 201 && res.json?.id) {
    world.createdIds.push(res.json.id);
    world.vars.id = res.json.id;
    world.vars.uploaded = body;
  }
  return res;
}

async function findInList(world: VoicemailWorld, id: string) {
  const res = await world.request("GET", "/api/voicemails");
  assert.equal(res.status, 200, `list returned ${res.status}`);
  return (res.json.voicemails as any[]).find((v) => v.id === id);
}

When("I upload a {int}-second recording", async function (this: VoicemailWorld, seconds: number) {
  await upload(this, makeWav(seconds));
});

When("I upload a file that is not a WAV recording", async function (this: VoicemailWorld) {
  await upload(this, Buffer.from("ID3\u0003 this is pretending to be an mp3".repeat(20)), "audio/mpeg");
});

When("I upload a recording larger than 30 MB", async function (this: VoicemailWorld) {
  await upload(this, makeWav(17 * 60)); // 17 min ≈ 32.6 MB (limit is 30 MiB = 31.46 MB)
});

Then("the response contains the new voicemail's id", function (this: VoicemailWorld) {
  const id = this.lastResponse().json?.id;
  assert.match(id ?? "", /^[0-9a-f-]{36}$/, `id: ${id}`);
});

Then("the voicemail is in the list", async function (this: VoicemailWorld) {
  const v = await findInList(this, this.vars.id);
  assert.ok(v, "voicemail not found in GET /api/voicemails");
  assert.ok(STATUSES.includes(v.status), `unexpected status ${v.status}`);
  this.vars.listed = v;
});

Then("it is listed with a duration of about {int} seconds", function (this: VoicemailWorld, seconds: number) {
  const d = this.vars.listed.duration_seconds;
  assert.ok(Math.abs(d - seconds) < 0.1, `duration_seconds was ${d}`);
});

Then("it is listed with a creation time within the last minute", function (this: VoicemailWorld) {
  const created = Date.parse(this.vars.listed.created_at);
  assert.ok(Number.isFinite(created), `created_at: ${this.vars.listed.created_at}`);
  assert.ok(Math.abs(Date.now() - created) < 60_000, `created_at: ${this.vars.listed.created_at}`);
});

Then("the voicemail is not in the list", async function (this: VoicemailWorld) {
  assert.equal(await findInList(this, this.vars.id), undefined);
});

When("I fetch its audio", async function (this: VoicemailWorld) {
  await this.send("GET", `/api/voicemails/${this.vars.id}/audio`);
});

When("I fetch bytes {int} to {int} of its audio", async function (this: VoicemailWorld, from: number, to: number) {
  await this.send("GET", `/api/voicemails/${this.vars.id}/audio`, { headers: { range: `bytes=${from}-${to}` } });
});

When("I fetch the audio of a voicemail that does not exist", async function (this: VoicemailWorld) {
  await this.send("GET", `/api/voicemails/00000000-0000-4000-8000-000000000000/audio`);
});

When("I fetch audio using an id that is not a valid id", async function (this: VoicemailWorld) {
  await this.send("GET", `/api/voicemails/..%2F..%2Fsecret/audio`);
});

Then("I receive exactly the WAV I uploaded", function (this: VoicemailWorld) {
  const res = this.lastResponse();
  assert.equal(res.headers.get("content-type"), "audio/wav");
  assert.ok(res.body.equals(this.vars.uploaded), `received ${res.body.length} bytes, uploaded ${this.vars.uploaded.length}`);
});

Then("I receive bytes {int} to {int} of the WAV I uploaded", function (this: VoicemailWorld, from: number, to: number) {
  const res = this.lastResponse();
  const total = this.vars.uploaded.length;
  assert.equal(res.headers.get("content-range"), `bytes ${from}-${to}/${total}`);
  assert.ok(res.body.equals(this.vars.uploaded.subarray(from, to + 1)), "range bytes differ from upload");
});

When("I delete the voicemail", async function (this: VoicemailWorld) {
  await this.send("DELETE", `/api/voicemails/${this.vars.id}`);
});
