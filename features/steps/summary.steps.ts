import { Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { VoicemailWorld } from "../support/world.ts";
import { eventually } from "../support/poll.ts";
import { addDays, localMoment, weekdayOf } from "../../src/dates.ts";

const TIMEZONE = process.env.TIMEZONE ?? "America/New_York";

async function listEntry(world: VoicemailWorld, id: string) {
  const res = await world.request("GET", "/api/voicemails");
  return (res.json.voicemails as any[]).find((v) => v.id === id);
}

async function waitForStatus(world: VoicemailWorld, status: string, seconds: number) {
  world.vars.v = await eventually(`voicemail ${world.vars.id} to be ${status}`, seconds, async () => {
    const v = await listEntry(world, world.vars.id);
    if (v?.status === "failed" && status !== "failed") throw new Error(`voicemail failed: ${v.error}`);
    return v?.status === status ? v : undefined;
  });
  const t = await world.request("GET", `/api/voicemails/${world.vars.id}/transcript`);
  world.vars.transcript = t.status === 200 ? t.text : "(none)";
}

/** Context appended to assertion failures: tuning the prompt needs to see what the model saw. */
const ctx = (world: VoicemailWorld) =>
  `\n  transcript: ${world.vars.transcript}\n  extracted:  ${JSON.stringify(world.vars.v)}`;

Given("the {string} voicemail has been processed", async function (this: VoicemailWorld, fixture: string) {
  const body = readFileSync(new URL(`../fixtures/${fixture}.wav`, import.meta.url));
  const res = await this.send("POST", "/api/voicemails", {
    body: new Uint8Array(body),
    headers: { "content-type": "audio/wav" },
  });
  assert.equal(res.status, 201, `upload failed: ${res.status} ${res.text}`);
  this.createdIds.push(res.json.id);
  this.vars.id = res.json.id;
  await waitForStatus(this, "done", 180);
});

Then("within {int} seconds the voicemail's status is {string}", async function (
  this: VoicemailWorld, seconds: number, status: string,
) {
  await waitForStatus(this, status, seconds);
});

Then("its summary file matches the list entry", async function (this: VoicemailWorld) {
  const res = await this.request("GET", `/api/voicemails/${this.vars.id}/summary`);
  assert.equal(res.status, 200, `summary endpoint returned ${res.status}`);
  const file = res.json;
  const v = this.vars.v;
  for (const field of ["caller_name", "callback_number", "date", "time", "summary", "urgent"]) {
    assert.ok(field in file, `summaries/${this.vars.id}.json lacks ${field}`);
    assert.deepEqual(file[field], v[field], `${field}: file ${JSON.stringify(file[field])} vs D1 ${JSON.stringify(v[field])}`);
  }
});

Then("the summary fields have the right types", function (this: VoicemailWorld) {
  const v = this.vars.v;
  for (const f of ["caller_name", "callback_number", "date", "time"]) {
    assert.ok(v[f] === null || typeof v[f] === "string", `${f} is ${typeof v[f]}`);
  }
  assert.equal(typeof v.summary, "string");
  assert.ok(v.summary.length > 0, "summary is empty");
  assert.equal(typeof v.urgent, "boolean");
  assert.equal(v.error, null, `error is set: ${v.error}`);
});

Then("the caller name includes {string}", function (this: VoicemailWorld, part: string) {
  assert.ok((this.vars.v.caller_name ?? "").toLowerCase().includes(part.toLowerCase()), `caller_name${ctx(this)}`);
});

Then("the {word} is empty", function (this: VoicemailWorld, field: string) {
  const key = { caller: "caller_name", callback: "callback_number", date: "date", time: "time" }[field] ?? field;
  assert.equal(this.vars.v[key], null, `${key} should be null${ctx(this)}`);
});

Then("the callback number is {string}", function (this: VoicemailWorld, expected: string) {
  assert.equal(this.vars.v.callback_number, expected, `callback_number${ctx(this)}`);
});

Then("the time is {string}", function (this: VoicemailWorld, expected: string) {
  assert.equal(this.vars.v.time, expected, `time${ctx(this)}`);
});

Then("the date is tomorrow", function (this: VoicemailWorld) {
  const today = localMoment(this.vars.v.created_at, TIMEZONE).date;
  assert.equal(this.vars.v.date, addDays(today, 1), `date (uploaded ${today})${ctx(this)}`);
});

Then("the date is the coming {word}", function (this: VoicemailWorld, weekday: string) {
  const today = localMoment(this.vars.v.created_at, TIMEZONE).date;
  let expected = addDays(today, 1);
  while (weekdayOf(expected) !== weekday) expected = addDays(expected, 1);
  assert.equal(this.vars.v.date, expected, `date (uploaded ${today})${ctx(this)}`);
});

Then("it is marked urgent", function (this: VoicemailWorld) {
  assert.equal(this.vars.v.urgent, true, `urgent${ctx(this)}`);
});

Then("it is not marked urgent", function (this: VoicemailWorld) {
  assert.equal(this.vars.v.urgent, false, `urgent${ctx(this)}`);
});

Then("the summary is under {int} words", function (this: VoicemailWorld, max: number) {
  const n = this.vars.v.summary.split(/\s+/).filter(Boolean).length;
  assert.ok(n < max, `summary has ${n} words${ctx(this)}`);
});

Then("the summary doesn't mention {string}", function (this: VoicemailWorld, text: string) {
  assert.ok(!this.vars.v.summary.toLowerCase().includes(text.toLowerCase()), `summary${ctx(this)}`);
});
