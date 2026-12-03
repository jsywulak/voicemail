import { deleteVoicemail, getVoicemail, insertVoicemail, listVoicemails, setStatus } from "./db";
import { FAILABLE_STAGES, type FailableStage } from "./errors";
import { allKeys, audioKey, isValidId } from "./keys";
import type { StepMessage } from "./queue";
import { deleteRuns, listRuns, readLatest, type Step, type Trigger } from "./runs";
import { parseWav } from "./wav";

export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const notFound = () => json({ error: "not found" }, 404);

type Route = {
  method: string;
  path: RegExp; // a capture group, if any, is the voicemail id
  handle: (request: Request, env: Env, id: string, url: URL) => Promise<Response> | Response;
};

const ID = "([^/]+)";
const ROUTES: Route[] = [
  { method: "GET", path: /^\/api\/health$/, handle: () => json({ ok: true }) },
  { method: "GET", path: /^\/api\/voicemails$/, handle: async (_r, env) => json({ voicemails: await listVoicemails(env.DB) }) },
  { method: "POST", path: /^\/api\/voicemails$/, handle: (request, env) => createVoicemail(request, env) },
  { method: "DELETE", path: new RegExp(`^/api/voicemails/${ID}$`), handle: (_r, env, id) => removeVoicemail(env, id) },
  { method: "GET", path: new RegExp(`^/api/voicemails/${ID}/audio$`), handle: (request, env, id) => streamAudio(request, env, id) },
  { method: "GET", path: new RegExp(`^/api/voicemails/${ID}/transcript$`), handle: (_r, env, id) => serveLatest(env, id, "transcribe") },
  { method: "GET", path: new RegExp(`^/api/voicemails/${ID}/summary$`), handle: (_r, env, id) => serveLatest(env, id, "summarize") },
  { method: "GET", path: new RegExp(`^/api/voicemails/${ID}/runs$`), handle: async (_r, env, id) => json({ runs: await listRuns(env, id) }) },
  { method: "POST", path: new RegExp(`^/api/voicemails/${ID}/retry$`), handle: (_r, env, id, url) => retry(env, id, url) },
];

/** Routes under /api/. Auth has already been checked. */
export async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  for (const route of ROUTES) {
    const match = route.method === request.method && route.path.exec(url.pathname);
    if (!match) continue;
    const id = match[1] ?? "";
    if (match[1] !== undefined && !isValidId(id)) return notFound();
    return route.handle(request, env, id, url);
  }
  return notFound();
}

async function createVoicemail(request: Request, env: Env): Promise<Response> {
  const tooLarge = () => json({ error: "recording is larger than 30 MB" }, 413);
  // Check the declared size first so an oversized upload isn't read into memory.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES) return tooLarge();
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_UPLOAD_BYTES) return tooLarge();

  const wav = parseWav(body);
  if (!wav) return json({ error: "expected a PCM WAV recording" }, 400);

  const failStage = request.headers.get("x-test-fail-stage");
  if (failStage !== null && !FAILABLE_STAGES.includes(failStage as FailableStage)) {
    return json({ error: `X-Test-Fail-Stage must be one of: ${FAILABLE_STAGES.join(", ")}` }, 400);
  }

  const id = crypto.randomUUID();
  // Row first, so the transcriber (triggered by the R2 write) always finds it.
  await insertVoicemail(env.DB, id, Math.round(wav.durationSeconds * 100) / 100);
  try {
    await env.BUCKET.put(audioKey(id), body, {
      httpMetadata: { contentType: "audio/wav" },
      customMetadata: failStage ? { failStage } : undefined,
    });
  } catch (err) {
    await setStatus(env.DB, id, "failed", `Storing the recording failed: ${err}`);
    return json({ error: "storing the recording failed", id }, 500);
  }
  return json({ id }, 201);
}

async function removeVoicemail(env: Env, id: string): Promise<Response> {
  const existed = await deleteVoicemail(env.DB, id);
  await env.BUCKET.delete(allKeys(id)); // audio, plus legacy transcripts/ and summaries/ files
  await deleteRuns(env, id);
  return existed ? new Response(null, { status: 204 }) : notFound();
}

async function streamAudio(request: Request, env: Env, id: string): Promise<Response> {
  let object: R2ObjectBody | null;
  try {
    object = await env.BUCKET.get(audioKey(id), { range: request.headers });
  } catch {
    return new Response(null, { status: 416 }); // unsatisfiable range
  }
  if (!object) return notFound();

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, max-age=3600");

  // R2 has already parsed the Range header; turn its answer into a Content-Range.
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (request.headers.has("range") && range) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    const length = range.suffix ?? range.length ?? object.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}

/** The latest transcript (as text) or summary (as JSON). */
async function serveLatest(env: Env, id: string, step: Step): Promise<Response> {
  const latest = await readLatest(env, id, step);
  if (!latest) return notFound();
  return step === "transcribe"
    ? new Response(String(latest.output), { headers: { "content-type": "text/plain; charset=utf-8" } })
    : json(latest.output);
}

/**
 * Replay a stage (?from=transcribe|summarize) by queueing it again. Earlier runs are kept;
 * the new one becomes the latest. A retry doesn't carry a test upload's failure flag.
 * scripts/reprocess.ts passes ?trigger=reprocess so its runs are labelled as such.
 */
async function retry(env: Env, id: string, url: URL): Promise<Response> {
  const from = url.searchParams.get("from");
  if (from !== null && from !== "transcribe" && from !== "summarize") {
    return json({ error: 'from must be "transcribe" or "summarize"' }, 400);
  }
  const trigger: Trigger = url.searchParams.get("trigger") === "reprocess" ? "reprocess" : "retry";
  if (!(await getVoicemail(env.DB, id))) return notFound();

  // No stage given (the list page's Retry button): reuse the transcript if there is one.
  const transcript = await readLatest(env, id, "transcribe");
  const stage: Step = from ?? (transcript ? "summarize" : "transcribe");

  if (stage === "transcribe") {
    if (!(await env.BUCKET.head(audioKey(id)))) {
      return json({ error: `can't retry from transcribe: ${audioKey(id)} doesn't exist` }, 409);
    }
    await setStatus(env.DB, id, "uploaded");
    await env.AUDIO_QUEUE.send({ id, step: "transcribe", trigger } satisfies StepMessage);
  } else {
    if (!transcript) return json({ error: "can't retry from summarize: there's no transcript yet" }, 409);
    await setStatus(env.DB, id, "transcribing");
    await env.SUMMARIZE_QUEUE.send({ id, step: "summarize", trigger, input: transcript.key } satisfies StepMessage);
  }
  return json({ id, retrying: stage }, 202);
}
