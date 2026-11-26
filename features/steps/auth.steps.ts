import { When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import type { VoicemailWorld } from "../support/world.ts";

async function submitLogin(world: VoicemailWorld, username: string, password: string, next = "/") {
  await world.send("POST", "/login", {
    body: new URLSearchParams({ username, password, next }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
}

When("I sign in with the correct username and password", async function (this: VoicemailWorld) {
  await submitLogin(this, process.env.APP_USERNAME ?? "", process.env.APP_PASSWORD ?? "", "/list");
});

When("I sign in with the password {string}", async function (this: VoicemailWorld, password: string) {
  await submitLogin(this, process.env.APP_USERNAME ?? "", password, "/list");
});

Then("I receive a session cookie", function (this: VoicemailWorld) {
  const cookie = this.lastResponse().headers.get("set-cookie") ?? "";
  assert.match(cookie, /^vm_session=\d+\.[\w-]+;/, `set-cookie: ${cookie || "none"}`);
  for (const attr of ["HttpOnly", "Secure", "SameSite=Lax"]) assert.ok(cookie.includes(attr), `cookie lacks ${attr}`);
  this.vars.session = cookie.split(";")[0];
});

Then("I do not receive a session cookie", function (this: VoicemailWorld) {
  assert.equal(this.lastResponse().headers.get("set-cookie"), null);
});

Then("the session cookie lets me GET {string}", async function (this: VoicemailWorld, path: string) {
  const res = await this.request("GET", path, { headers: { cookie: this.vars.session } });
  assert.equal(res.status, 200, `GET ${path} with session cookie returned ${res.status}`);
});

Then("a forged session cookie does not let me GET {string}", async function (this: VoicemailWorld, path: string) {
  const forged = `vm_session=${Math.floor(Date.now() / 1000) + 3600}.not-a-real-signature`;
  const res = await this.request("GET", path, { headers: { cookie: forged } });
  assert.equal(res.status, 401);
});

When("I send correct credentials as Basic auth to {string}", async function (this: VoicemailWorld, path: string) {
  const creds = Buffer.from(`${process.env.APP_USERNAME}:${process.env.APP_PASSWORD}`).toString("base64");
  await this.send("GET", path, { headers: { Authorization: `Basic ${creds}` } });
});
