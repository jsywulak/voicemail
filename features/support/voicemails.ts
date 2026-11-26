// Shared helpers for steps that upload voicemails and wait on the pipeline.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { VoicemailWorld } from "./world.ts";
import { eventually } from "./poll.ts";

/** A committed test recording from features/fixtures/. */
export const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}.wav`, import.meta.url));

/** POST a recording. A created voicemail becomes "the voicemail" and is deleted after the scenario. */
export async function upload(world: VoicemailWorld, body: Buffer, headers: Record<string, string> = {}) {
  const res = await world.send("POST", "/api/voicemails", {
    body: new Uint8Array(body),
    headers: { "content-type": "audio/wav", ...headers },
  });
  if (res.status === 201 && res.json?.id) {
    world.createdIds.push(res.json.id);
    world.vars.id = res.json.id;
    world.vars.uploaded = body;
  }
  return res;
}

/** Like upload(), but the upload must succeed. */
export async function uploadOk(world: VoicemailWorld, body: Buffer, headers: Record<string, string> = {}) {
  const res = await upload(world, body, headers);
  assert.equal(res.status, 201, `upload failed: ${res.status} ${res.text}`);
  return res;
}

export async function listEntry(world: VoicemailWorld, id: string) {
  const res = await world.request("GET", "/api/voicemails");
  assert.equal(res.status, 200, `list returned ${res.status}`);
  return (res.json.voicemails as any[]).find((v) => v.id === id);
}

/**
 * Wait until "the voicemail" reaches `status`, then remember its list entry
 * (vars.v) and transcript (vars.transcript). Fails fast if it fails unexpectedly.
 */
export async function waitForStatus(world: VoicemailWorld, status: string, seconds: number) {
  world.vars.v = await eventually(`voicemail ${world.vars.id} to be ${status}`, seconds, async () => {
    const v = await listEntry(world, world.vars.id);
    if (v?.status === "failed" && status !== "failed") throw new Error(`voicemail failed: ${v.error}`);
    return v?.status === status ? v : undefined;
  });
  const t = await world.request("GET", `/api/voicemails/${world.vars.id}/transcript`);
  world.vars.transcript = t.status === 200 ? t.text : "(none)";
}
