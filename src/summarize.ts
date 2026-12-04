import { getVoicemail, saveSummary, setStatus } from "./db";
import { failIfForced } from "./errors";
import { VOCABULARY } from "./vocabulary";
import { normalizeSummary, type Summary } from "./normalize";
import type { StepMessage } from "./queue";
import { newRun, readLatest, readRunOutput, saveFailedRun, saveRun } from "./runs";

const NO_SPEECH: Summary = {
  called_at: null,
  caller_name: null,
  callback_number: null,
  summary: "No message (no speech detected)",
  urgent: false,
};

export const SYSTEM_PROMPT = `You extract details from office voicemail transcripts. Reply with a single JSON object and nothing else.

The recording usually starts (or occasionally ends) with the phone system announcing when the message came in, e.g. "Received today at 9:08 AM" or "yesterday at 10:59 PM". It may be surrounded by phone menu prompts like "press 5 to repeat". That announcement is not part of the caller's message. It is only ever at the very start or the very end of the transcript: a day or time said anywhere else is the caller talking, not the announcement.

The transcript comes from speech recognition, which often mis-hears words. This is a veterinary clinic; words its callers often use: ${VOCABULARY.join(", ")}.

Fields:
- call_day: "today" or "yesterday", from the phone system's announcement. If the announcement gives a time but no day, use "today". null if there is no announcement.
- call_time: the time in that announcement, as HH:MM in 24-hour time ("10:59 PM" is "22:59", "8 0 4 a.m." is "08:04"). null if there is no announcement.
- name_quote: the exact words from the transcript where the caller says who they are (e.g. "hi my name is dana whitfield from acme plumbing"), copied word for word. null if they never say their name.
- caller_name: the caller's name exactly as it is first written in the transcript. If they state their company, append it after a comma, e.g. "Dana Whitfield, Acme Plumbing". null if they don't say their name. Never guess or invent a name.
- name_spellings: if the caller says their name more than once and the transcript spells it differently (e.g. "kenika" and later "camiga"), every spelling, copied from the transcript in the order they appear. Otherwise null.
- callback_number: the phone number they want a call back on, exactly as spoken, formatted like 555-123-4567. Add an extension as " x204". null if no complete number is given. Never invent, guess or complete digits: if the number is cut off or incomplete, use null.
- summary: plain sentences for the staff member who will call back: usually one or two sentences (15 to 40 words), up to three sentences (about 60 words) when the caller gives a lot of detail. Say which animal and what's wrong (symptoms and how long), and what the caller is asking for (an appointment, a same-day or sick visit, a refill, advice). Keep any details staff need before calling: budgets or cost limits, what the caller does or doesn't want done, medications, timing, and fallback requests such as a waitlist or another location. Don't say they want or request a callback (every caller does), and skip anything that wasn't said. Never include the caller's name or phone number in the summary: they are shown separately. If the transcript obviously mis-hears a word, especially one from the clinic's list above, write the correct word (e.g. "diary of yosef" is "diarrhea", "access" is "abscess"); if a detail is too garbled to understand, leave it out rather than guess. Example: "Dog has been limping on his back left leg since Sunday and won't put weight on it; wants an appointment this week, mornings only, and asks whether an X-ray will be needed."
- urgent: true only if the caller says it is urgent, an emergency, time-sensitive, or needs action today. Otherwise false.`;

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

async function askModel(env: Env, transcript: string): Promise<ModelAnswer> {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Transcript:\n"""\n${transcript}\n"""`,
    },
  ];
  const model = env.LLM_MODEL as Parameters<Ai["run"]>[0];
  // No response_format: with a JSON schema this model almost always returned null names
  // (0 of 10 real voicemails, vs 8 of 10 without it, 2026-12-02). The prompt asks for
  // JSON and parseModelOutput reads it leniently. name_quote comes first so the model
  // finds where the caller introduced themselves before naming them; it's kept in the
  // run file's raw_output but isn't one of the app's fields.
  const params = { temperature: 0, max_tokens: 400, response_format: null };
  const result: any = await env.AI.run(model, { messages, temperature: params.temperature, max_tokens: params.max_tokens } as any);
  return { raw: result?.response, parsed: parseModelOutput(result?.response), params, notes: [] };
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
      const answer = await askModel(env, transcript);
      run.duration_ms = Date.now() - started;
      run.params = answer.params;
      run.raw_output = answer.raw;
      run.notes.push(...answer.notes);
      summary = normalizeSummary(answer.parsed, transcript, row.created_at, env.TIMEZONE);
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
