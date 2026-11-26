import { getVoicemail, setStatus } from "./db";
import { ForcedFailure } from "./errors";
import { parseKey } from "./keys";
import { summarize } from "./summarize";
import { transcribe } from "./transcribe";

/** Body of an R2 event notification message. */
interface R2Event {
  action: string;
  bucket: string;
  object: { key: string; size?: number; eTag?: string };
  eventTime: string;
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** What each R2 prefix's consumer does, for error messages people read in the list. */
const STAGE_NAMES: Record<string, string> = { audio: "transcribe", transcripts: "summarize", summaries: "summaries" };

export async function handleBatch(batch: MessageBatch<R2Event>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const parsed = parseKey(message.body?.object?.key ?? "");
    if (!parsed) {
      console.warn(`ignoring message for key ${message.body?.object?.key}`);
      message.ack();
      continue;
    }
    const { stage, id } = parsed;

    if (batch.queue === "vm-dlq") {
      await markFailed(env, id, stage);
      message.ack();
      continue;
    }

    try {
      if (batch.queue === "vm-audio" && stage === "audio") {
        await transcribe(env, id);
      } else if (batch.queue === "vm-transcripts" && stage === "transcripts") {
        await summarize(env, id);
      } else {
        console.warn(`no handler for ${stage} on ${batch.queue}`);
      }
      message.ack();
    } catch (err) {
      const error = `Attempt ${message.attempts} of the ${STAGE_NAMES[stage]} stage failed: ${describe(err)}`;
      console.error(`${id}: ${error}`);
      // Keep the current status but record the error, so the list shows what's happening.
      const row = await getVoicemail(env.DB, id);
      if (row) await setStatus(env.DB, id, row.status, error);
      message.retry({ delaySeconds: err instanceof ForcedFailure ? 1 : 30 * message.attempts });
    }
  }
}

/** Messages land on the DLQ after max_retries: make the failure visible in the list. */
async function markFailed(env: Env, id: string, stage: string): Promise<void> {
  const row = await getVoicemail(env.DB, id);
  if (!row) return;
  const error = row.error ?? `The ${STAGE_NAMES[stage]} stage failed after all retries`;
  await setStatus(env.DB, id, "failed", error);
  console.error(`${id}: marked failed (${error})`);
}
