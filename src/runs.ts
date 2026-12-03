// Every model output is kept as a "run" file in R2, with the metadata needed to explain
// how it was produced. The app only ever uses the latest applied run of each step.
//
//   runs/{id}/{step}/{YYYY-MM-DDTHHMMSSZ}-{4 hex}.json   each applied version
//   runs/{id}/{step}/latest.json                          copy of the newest applied version
//   runs/{id}/{step}/failed/{…}.json                      failed attempts, with the error
//
// R2 has no links, so latest.json is a real copy; every run file carries its own `key`.
import { summaryKey, transcriptKey } from "./keys";

export type Step = "transcribe" | "summarize";
export type Trigger = "upload" | "retry" | "reprocess";

export interface Run {
  key?: string;
  voicemail_id: string;
  step: Step;
  created_at: string;
  trigger: Trigger | "unknown";
  applied: boolean;
  experiment: string | null;
  worker_version: string | null;
  source_commit: string | null;
  input: string | null;
  model: string | null;
  params: Record<string, unknown> | null;
  prompt: string | null;
  raw_output: unknown;
  output: unknown;
  error: string | null;
  duration_ms: number | null;
  notes: string[];
}

/** 2026-12-02T13:14:05.123Z → 2026-12-02T131405Z (sortable, no colons). */
const compact = (iso: string) => iso.replace(/\.\d+Z$/, "Z").replace(/:/g, "");

const randomHex = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) => b.toString(16).padStart(2, "0")).join("");

export const runsPrefix = (id: string) => `runs/${id}/`;
export const latestKey = (id: string, step: Step) => `runs/${id}/${step}/latest.json`;
const runKey = (run: Run, failed: boolean) =>
  `runs/${run.voicemail_id}/${run.step}/${failed ? "failed/" : ""}${compact(run.created_at)}-${randomHex()}.json`;

/** A run started now by this Worker version; the stage fills in model, output, etc. */
export function newRun(env: Env, id: string, step: Step, trigger: Trigger, input: string | null): Run {
  return {
    voicemail_id: id,
    step,
    created_at: new Date().toISOString(),
    trigger,
    applied: true,
    experiment: null,
    worker_version: env.CF_VERSION_METADATA?.id ?? null,
    source_commit: (env.GIT_COMMIT as string) || null,
    input,
    model: null,
    params: null,
    prompt: null,
    raw_output: null,
    output: null,
    error: null,
    duration_ms: null,
    notes: [],
  };
}

const putJson = (env: Env, key: string, value: unknown) =>
  env.BUCKET.put(key, JSON.stringify(value, null, 2) + "\n", { httpMetadata: { contentType: "application/json" } });

/**
 * Save an applied run and make it the latest. Throws if either write fails, so the
 * stage fails and the queue retries it: latest.json never silently lags behind.
 */
export async function saveRun(env: Env, run: Run): Promise<string> {
  const key = runKey(run, false);
  const saved = { key, ...run, applied: true };
  await putJson(env, key, saved);
  await putJson(env, latestKey(run.voicemail_id, run.step), saved);
  return key;
}

/** Record a failed attempt. Best effort: never hides the stage's own error. */
export async function saveFailedRun(env: Env, run: Run, err: unknown): Promise<void> {
  const key = runKey(run, true);
  try {
    await putJson(env, key, { key, ...run, applied: false, error: err instanceof Error ? err.message : String(err) });
  } catch (writeErr) {
    console.error(`${run.voicemail_id}: couldn't record failed ${run.step} attempt: ${writeErr}`);
  }
}

/**
 * The latest applied run of a step, or null if there isn't one.
 * TEMPORARY: falls back to the legacy transcripts/{id}.txt / summaries/{id}.json for
 * voicemails processed before runs/ existed. Remove once those files are deleted.
 */
export async function readLatest(env: Env, id: string, step: Step): Promise<Pick<Run, "output"> & { key: string } | null> {
  const latest = await env.BUCKET.get(latestKey(id, step));
  if (latest) return (await latest.json()) as Run & { key: string };

  const legacyKey = step === "transcribe" ? transcriptKey(id) : summaryKey(id);
  const legacy = await env.BUCKET.get(legacyKey);
  if (!legacy) return null;
  return { key: legacyKey, output: step === "transcribe" ? await legacy.text() : await legacy.json() };
}

/** The output of a specific run (a summarize run's `input`), or null if it's gone. */
export async function readRunOutput(env: Env, key: string): Promise<unknown> {
  const object = await env.BUCKET.get(key);
  if (!object) return null;
  if (key.endsWith(".txt")) return object.text(); // legacy transcripts/{id}.txt (TEMPORARY)
  return ((await object.json()) as Run).output;
}

async function listKeys(env: Env, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BUCKET.list({ prefix, cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

/** Every run file of a voicemail (applied and failed, not the latest.json copies), oldest first per step. */
export async function listRuns(env: Env, id: string): Promise<Run[]> {
  const keys = (await listKeys(env, runsPrefix(id))).filter((k) => !k.endsWith("/latest.json")).sort();
  const runs = await Promise.all(
    keys.map(async (key) => {
      const object = await env.BUCKET.get(key);
      return object ? { ...((await object.json()) as Run), key } : null;
    }),
  );
  return runs.filter((r) => r !== null);
}

export async function deleteRuns(env: Env, id: string): Promise<void> {
  const keys = await listKeys(env, runsPrefix(id));
  for (let i = 0; i < keys.length; i += 1000) await env.BUCKET.delete(keys.slice(i, i + 1000));
}
