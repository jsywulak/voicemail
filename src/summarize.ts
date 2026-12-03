import { calendarContext } from "./dates";
import { getVoicemail, saveSummary, setStatus } from "./db";
import { failIfForced } from "./errors";
import { normalizeSummary, type Summary } from "./normalize";
import type { StepMessage } from "./queue";
import { newRun, readLatest, readRunOutput, saveFailedRun, saveRun } from "./runs";

const NO_SPEECH: Summary = {
  caller_name: null,
  callback_number: null,
  date: null,
  time: null,
  summary: "No message (no speech detected)",
  urgent: false,
};

const SYSTEM_PROMPT = `You extract details from office voicemail transcripts. Reply with a single JSON object and nothing else.

Fields:
- caller_name: the caller's name exactly as they said it. If they state their company, append it after a comma, e.g. "Dana Whitfield, Acme Plumbing". null if they don't say their name. Never guess or invent a name.
- callback_number: the phone number they want a call back on, exactly as spoken, formatted like 555-123-4567. Add an extension as " x204". null if no complete number is given. Never invent, guess or complete digits: if the number is cut off or incomplete, use null.
- date: a specific date the caller mentions (an appointment, visit or deadline) as YYYY-MM-DD, taken from the calendar provided. "Tomorrow" and weekday names must be looked up in that calendar. null if no specific day is mentioned (e.g. "later this week", "soon").
- time: a specific time the caller mentions, as HH:MM in 24-hour time ("3 PM" is "15:00", "10:30 in the morning" is "10:30"). null if none.
- summary: what the caller wants, in under 20 words. Do not include the caller's name.
- urgent: true only if the caller says it is urgent, an emergency, time-sensitive, or needs action today. Otherwise false.`;

const SCHEMA = {
  type: "object",
  properties: {
    caller_name: { type: ["string", "null"] },
    callback_number: { type: ["string", "null"] },
    date: { type: ["string", "null"] },
    time: { type: ["string", "null"] },
    summary: { type: "string" },
    urgent: { type: "boolean" },
  },
  required: ["caller_name", "callback_number", "date", "time", "summary", "urgent"],
};

/** Pull a JSON object out of a model response that may be an object or a string. */
function parseModelOutput(response: unknown): Record<string, unknown> {
  if (response && typeof response === "object") return response as Record<string, unknown>;
  if (typeof response === "string") {
    const start = response.indexOf("{");
    const end = response.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(response.slice(start, end + 1));
  }
  throw new Error(`Model returned no JSON object: ${String(response).slice(0, 200)}`);
}

/** What the model returned, and how it was asked (recorded in the summarize run). */
interface ModelAnswer {
  raw: unknown; // the model's response before parsing
  parsed: Record<string, unknown>;
  params: Record<string, unknown>;
  notes: string[];
}

async function askModel(env: Env, transcript: string, createdAt: string): Promise<ModelAnswer> {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `${calendarContext(createdAt, env.TIMEZONE)}\n\nTranscript:\n"""\n${transcript}\n"""`,
    },
  ];
  const model = env.LLM_MODEL as Parameters<Ai["run"]>[0];
  const settings = { temperature: 0, max_tokens: 400 };
  const schemaParams = { ...settings, response_format: { type: "json_schema", json_schema: SCHEMA } };
  try {
    const result: any = await env.AI.run(model, { messages, ...schemaParams } as any);
    return { raw: result?.response, parsed: parseModelOutput(result?.response), params: schemaParams, notes: [] };
  } catch (err) {
    // JSON mode isn't guaranteed ("JSON Mode couldn't be met"); retry once with
    // the prompt alone and parse leniently.
    const reason = `JSON mode failed (${err instanceof Error ? err.message : err}); retried without response_format`;
    console.warn(reason);
    const result: any = await env.AI.run(model, { messages, ...settings } as any);
    return {
      raw: result?.response,
      parsed: parseModelOutput(result?.response),
      params: { ...settings, response_format: null },
      notes: [reason],
    };
  }
}

/** Stage 3: a transcribe run → LLM → a summarize run + D1 row (done). */
export async function summarize(env: Env, msg: StepMessage): Promise<void> {
  const { id } = msg;
  const row = await getVoicemail(env.DB, id);
  if (!row) {
    console.warn(`summarize: voicemail ${id} no longer exists; skipping`);
    return;
  }
  await setStatus(env.DB, id, "summarizing");

  const run = newRun(env, id, "summarize", msg.trigger, msg.input ?? null);
  try {
    failIfForced(msg.failStage, "summarize");
    run.input ??= (await readLatest(env, id, "transcribe"))?.key ?? null;
    if (!run.input) throw new Error(`Voicemail ${id} has no transcript to summarize`);
    const output = await readRunOutput(env, run.input);
    if (typeof output !== "string") throw new Error(`Transcript ${run.input} is missing from storage`);
    const transcript = output.trim();

    let summary: Summary;
    if (transcript.split(/\s+/).filter(Boolean).length < 2) {
      // Fewer than 2 words: nothing worth sending to the model.
      run.model = "none";
      summary = NO_SPEECH;
    } else {
      run.model = env.LLM_MODEL;
      run.prompt = SYSTEM_PROMPT;
      const started = Date.now();
      const answer = await askModel(env, transcript, row.created_at);
      run.duration_ms = Date.now() - started;
      run.params = answer.params;
      run.raw_output = answer.raw;
      run.notes.push(...answer.notes);
      summary = normalizeSummary(answer.parsed, transcript);
    }
    run.output = summary;

    if (!(await getVoicemail(env.DB, id))) return; // deleted meanwhile
    const key = await saveRun(env, run);
    await saveSummary(env.DB, id, summary);
    console.log(`summarize: ${id} → ${key} ${JSON.stringify(summary)}`);
  } catch (err) {
    await saveFailedRun(env, run, err);
    throw err;
  }
}
