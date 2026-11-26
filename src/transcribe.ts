import { toBase64 } from "./base64";
import { getVoicemail, setStatus } from "./db";
import { failIfForced } from "./errors";
import { audioKey, transcriptKey } from "./keys";

export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";

/** Stage 2: audio/{id}.wav → Whisper → transcripts/{id}.txt */
export async function transcribe(env: Env, id: string): Promise<void> {
  if (!(await getVoicemail(env.DB, id))) {
    console.warn(`transcribe: voicemail ${id} no longer exists; skipping`);
    return;
  }
  await setStatus(env.DB, id, "transcribing");

  const audio = await env.BUCKET.get(audioKey(id));
  if (!audio) throw new Error(`Recording audio/${id}.wav is missing from storage`);
  failIfForced(audio, "transcribe");

  const result = await env.AI.run(WHISPER_MODEL, {
    audio: toBase64(await audio.arrayBuffer()),
    language: "en",
    vad_filter: true,
    // Reduces repetition loops on long or noisy recordings.
    condition_on_previous_text: false,
  });
  const text = (result.text ?? "").trim();

  // The voicemail may have been deleted while Whisper was running.
  if (!(await getVoicemail(env.DB, id))) return;
  await env.BUCKET.put(transcriptKey(id), text, {
    httpMetadata: { contentType: "text/plain; charset=utf-8" },
    customMetadata: audio.customMetadata, // carries a test's failStage on to the summarizer
  });
  console.log(`transcribe: ${id} → ${text.length} chars`);
}
