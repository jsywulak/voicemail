import { deleteVoicemail, getVoicemail, insertVoicemail, listVoicemails, setStatus } from "./db";
import { FAILABLE_STAGES, type FailableStage } from "./errors";
import { allKeys, audioKey, isValidId, summaryKey, transcriptKey } from "./keys";
import { parseWav } from "./wav";

export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const notFound = () => json({ error: "not found" }, 404);

/** Routes under /api/. Auth has already been checked. */
export async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const method = request.method;

  if (parts.length === 2 && parts[1] === "health" && method === "GET") return json({ ok: true });

  if (parts[1] !== "voicemails") return notFound();

  if (parts.length === 2) {
    if (method === "GET") return json({ voicemails: await listVoicemails(env.DB) });
    if (method === "POST") return createVoicemail(request, env);
    return notFound();
  }

  const id = parts[2];
  if (!isValidId(id)) return notFound();

  if (parts.length === 3 && method === "DELETE") return removeVoicemail(env, id);
  if (parts.length === 4 && parts[3] === "retry" && method === "POST") return retry(env, id, url.searchParams.get("from"));
  if (parts.length === 4 && parts[3] === "audio" && method === "GET") return streamAudio(request, env, id);
  if (parts.length === 4 && parts[3] === "transcript" && method === "GET") return getTranscript(env, id);
  if (parts.length === 4 && parts[3] === "summary" && method === "GET") return getSummary(env, id);
  return notFound();
}

async function createVoicemail(request: Request, env: Env): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return json({ error: "recording is larger than 30 MB" }, 413);

  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_UPLOAD_BYTES) return json({ error: "recording is larger than 30 MB" }, 413);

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
  await env.BUCKET.delete(allKeys(id));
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

  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (request.headers.has("range") && range) {
    const length = range.suffix ?? range.length ?? object.size - (range.offset ?? 0);
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}

async function getTranscript(env: Env, id: string): Promise<Response> {
  const object = await env.BUCKET.get(transcriptKey(id));
  if (!object) return notFound();
  return new Response(object.body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}

async function getSummary(env: Env, id: string): Promise<Response> {
  const object = await env.BUCKET.get(summaryKey(id));
  if (!object) return notFound();
  return new Response(object.body, { headers: { "content-type": "application/json" } });
}

/**
 * Replay a stage (?from=transcribe|summarize) by re-writing its input object: the R2 write fires the same
 * event notification as the original. Re-writing drops any test failure flag.
 */
async function retry(env: Env, id: string, from: string | null): Promise<Response> {
  if (from !== null && from !== "transcribe" && from !== "summarize") {
    return json({ error: 'from must be "transcribe" or "summarize"' }, 400);
  }
  if (!(await getVoicemail(env.DB, id))) return notFound();
  // No stage given (the list page's Retry button): reuse the transcript if there is one.
  const stage = from ?? ((await env.BUCKET.head(transcriptKey(id))) ? "summarize" : "transcribe");

  const key = stage === "transcribe" ? audioKey(id) : transcriptKey(id);
  const object = await env.BUCKET.get(key);
  if (!object) {
    return json({ error: `can't retry from ${stage}: ${key} doesn't exist` }, 409);
  }
  const body = await object.arrayBuffer();
  await setStatus(env.DB, id, stage === "transcribe" ? "uploaded" : "transcribing");
  await env.BUCKET.put(key, body, { httpMetadata: object.httpMetadata });
  return json({ id, retrying: stage }, 202);
}
