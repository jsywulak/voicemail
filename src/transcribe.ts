import { toBase64 } from "./base64";
import { getVoicemail, setStatus } from "./db";
import { failIfForced } from "./errors";
import { audioKey } from "./keys";
import type { StepMessage } from "./queue";
import { newRun, saveFailedRun, saveRun } from "./runs";

export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";

const WHISPER_PARAMS = {
  language: "en",
  vad_filter: true,
  // Reduces repetition loops on long or noisy recordings.
  condition_on_previous_text: false,
};

/** Stage 2: audio/{id}.wav → Whisper → a transcribe run, then hand over to the summarizer. */
export async function transcribe(env: Env, msg: StepMessage): Promise<void> {
  const { id } = msg;
  if (!(await getVoicemail(env.DB, id))) {
    console.warn(`transcribe: voicemail ${id} no longer exists; skipping`);
    return;
  }
  await setStatus(env.DB, id, "transcribing");

  const run = newRun(env, id, "transcribe", msg.trigger, audioKey(id));
  run.model = WHISPER_MODEL;
  run.params = WHISPER_PARAMS;
  try {
    const audio = await env.BUCKET.get(audioKey(id));
    if (!audio) throw new Error(`Recording audio/${id}.wav is missing from storage`);
    // The test failure flag rides on the uploaded file; a retry doesn't carry it.
    const failStage = msg.trigger === "upload" ? audio.customMetadata?.failStage : undefined;
    failIfForced(failStage, "transcribe");

    const started = Date.now();
    const result = await env.AI.run(WHISPER_MODEL, { audio: toBase64(await audio.arrayBuffer()), ...WHISPER_PARAMS });
    run.duration_ms = Date.now() - started;
    run.raw_output = result;
    run.output = (result.text ?? "").trim();

    // The voicemail may have been deleted while Whisper was running.
    if (!(await getVoicemail(env.DB, id))) return;
    const key = await saveRun(env, run);
    await env.SUMMARIZE_QUEUE.send({
      id, step: "summarize", trigger: msg.trigger, input: key, ...(failStage ? { failStage } : {}),
    } satisfies StepMessage);
    console.log(`transcribe: ${id} → ${key} (${(run.output as string).length} chars)`);
  } catch (err) {
    await saveFailedRun(env, run, err);
    throw err;
  }
}
