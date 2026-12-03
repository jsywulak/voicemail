// Steps for run files (runs/{id}/{step}/…), seen through GET /api/voicemails/{id}/runs.
import { Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";
import { eventually } from "../support/poll.ts";

interface Run {
  key: string;
  step: string;
  trigger: string;
  applied: boolean;
  input: string | null;
  model: string;
  params: Record<string, unknown> | null;
  prompt: string | null;
  worker_version: string | null;
  output: unknown;
  error: string | null;
}

async function runs(world: VoicemailWorld): Promise<Run[]> {
  const res = await world.request("GET", `/api/voicemails/${world.vars.id}/runs`);
  assert.equal(res.status, 200, `runs endpoint returned ${res.status}: ${res.text}`);
  return res.json.runs;
}

const isFailed = (r: Run) => r.key.includes("/failed/");

/** Applied (non-failed) runs of one step, oldest first. */
const applied = (all: Run[], step: string) =>
  all.filter((r) => r.step === step && !isFailed(r)).sort((a, b) => a.key.localeCompare(b.key));

async function latest(world: VoicemailWorld, step: string): Promise<Run> {
  const list = applied(await runs(world), step);
  assert.ok(list.length > 0, `no ${step} runs`);
  return list[list.length - 1];
}

const describe = (all: Run[]) => all.map((r) => r.key).join("\n    ") || "(none)";

Then(/^the voicemail has (\d+) "(\w+)" runs?$/, async function (this: VoicemailWorld, n: string, step: string) {
  const all = await runs(this);
  assert.equal(applied(all, step).length, Number(n), `run files:\n    ${describe(all)}`);
});

Then(/^within (\d+) seconds the voicemail has (\d+) "(\w+)" runs?$/, async function (
  this: VoicemailWorld, seconds: string, n: string, step: string,
) {
  await runs(this); // fail fast if the endpoint itself is broken, rather than polling an error
  await eventually(`${n} ${step} runs for ${this.vars.id}`, Number(seconds), async () =>
    applied(await runs(this), step).length >= Number(n),
  );
  const all = await runs(this);
  assert.equal(applied(all, step).length, Number(n), `run files:\n    ${describe(all)}`);
});

Then("the latest {string} run used the model {string}", async function (this: VoicemailWorld, step: string, model: string) {
  assert.equal((await latest(this, step)).model, model);
});

Then("the latest {string} run was triggered by {string}", async function (this: VoicemailWorld, step: string, trigger: string) {
  assert.equal((await latest(this, step)).trigger, trigger);
});

Then("the latest {string} run's input is the latest {string} run", async function (
  this: VoicemailWorld, step: string, inputStep: string,
) {
  const run = await latest(this, step);
  const input = await latest(this, inputStep);
  assert.equal(run.input, input.key);
});

Then("the latest {string} run records its prompt, settings and Worker version", async function (this: VoicemailWorld, step: string) {
  const run = await latest(this, step);
  assert.ok(run.prompt && run.prompt.length > 0, "prompt is missing");
  assert.ok(run.params && "temperature" in run.params, `params: ${JSON.stringify(run.params)}`);
  assert.ok(run.worker_version, "worker_version is missing");
  assert.equal(run.applied, true);
});

Then("the transcript is the latest {string} run's output", async function (this: VoicemailWorld, step: string) {
  const res = await this.request("GET", `/api/voicemails/${this.vars.id}/transcript`);
  assert.equal(res.status, 200, `transcript endpoint returned ${res.status}`);
  assert.equal(res.text, (await latest(this, step)).output);
});

Then("the summary is the latest {string} run's output", async function (this: VoicemailWorld, step: string) {
  const res = await this.request("GET", `/api/voicemails/${this.vars.id}/summary`);
  assert.equal(res.status, 200, `summary endpoint returned ${res.status}`);
  assert.deepEqual(res.json, (await latest(this, step)).output);
});

Then("it has failed {string} attempts whose error mentions {string}", async function (
  this: VoicemailWorld, step: string, text: string,
) {
  const failed = (await runs(this)).filter((r) => r.step === step && isFailed(r));
  assert.ok(failed.length > 0, `no failed ${step} attempts recorded`);
  for (const r of failed) {
    assert.equal(r.applied, false, `${r.key} should not be applied`);
    assert.ok((r.error ?? "").toLowerCase().includes(text.toLowerCase()), `${r.key} error: ${r.error}`);
  }
});

Then("the voicemail has no run files at all", async function (this: VoicemailWorld) {
  const all = await runs(this);
  assert.equal(all.length, 0, `run files left:\n    ${describe(all)}`);
});
