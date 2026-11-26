import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";

Given("I am an anonymous visitor", function (this: VoicemailWorld) {
  this.authenticated = false;
});

Given("I am signed in", function (this: VoicemailWorld) {
  this.authenticated = true;
});

When("I GET {string}", async function (this: VoicemailWorld, path: string) {
  await this.send("GET", path);
});

Then("the response status is {int}", function (this: VoicemailWorld, status: number) {
  const res = this.lastResponse();
  assert.equal(res.status, status, `body: ${res.text.slice(0, 500)}`);
});

Then("the response JSON field {string} is {string}", function (this: VoicemailWorld, field: string, expected: string) {
  const json = this.lastResponse().json;
  assert.ok(json, "response was not JSON");
  assert.deepEqual(json[field], JSON.parse(expected));
});

Then("I am redirected to {string}", function (this: VoicemailWorld, expected: string) {
  const res = this.lastResponse();
  assert.ok([301, 302, 303].includes(res.status), `expected a redirect, got ${res.status}`);
  assert.equal(res.headers.get("location"), expected);
});
