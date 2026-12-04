import { Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";
import { addDays, localMoment, localToUtc, weekdayOf } from "../../src/dates.ts";
import { fixture, uploadOk, waitForStatus } from "../support/voicemails.ts";

const TIMEZONE = process.env.TIMEZONE ?? "America/New_York";

/** Context appended to assertion failures: tuning the prompt needs to see what the model saw. */
const ctx = (world: VoicemailWorld) =>
  `\n  transcript: ${world.vars.transcript}\n  extracted:  ${JSON.stringify(world.vars.v)}`;

Given("the {string} voicemail has been processed", async function (this: VoicemailWorld, name: string) {
  await uploadOk(this, fixture(name));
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
  for (const field of ["called_at", "caller_name", "callback_number", "date", "time", "summary", "urgent"]) {
    assert.ok(field in file, `the summary of ${this.vars.id} lacks ${field}`);
    assert.deepEqual(file[field], v[field], `${field}: file ${JSON.stringify(file[field])} vs D1 ${JSON.stringify(v[field])}`);
  }
});

Then("the summary fields have the right types", function (this: VoicemailWorld) {
  const v = this.vars.v;
  for (const f of ["caller_name", "callback_number", "date", "time"]) {
    assert.ok(v[f] === null || typeof v[f] === "string", `${f} is ${typeof v[f]}`);
  }
  if (v.called_at !== null) {
    assert.equal(typeof v.called_at, "string", `called_at is ${typeof v.called_at}`);
    assert.ok(!Number.isNaN(Date.parse(v.called_at)), `called_at ${v.called_at} isn't a timestamp`);
    assert.ok(Date.parse(v.called_at) <= Date.parse(v.created_at) + 60_000, `called_at ${v.called_at} is after created_at ${v.created_at}`);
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

Then("the call time is empty", function (this: VoicemailWorld) {
  assert.equal(this.vars.v.called_at, null, `called_at should be null${ctx(this)}`);
});

Then("the call time is yesterday at {string}", function (this: VoicemailWorld, time: string) {
  const today = localMoment(this.vars.v.created_at, TIMEZONE).date;
  const expected = localToUtc(addDays(today, -1), time, TIMEZONE);
  assert.equal(this.vars.v.called_at, expected, `called_at (recorded ${today})${ctx(this)}`);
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
