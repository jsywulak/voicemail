import { getVoicemail, setStatus } from "./db";
import { ForcedFailure } from "./errors";
import { parseKey, transcriptKey } from "./keys";
import type { Step, Trigger } from "./runs";
import { summarize } from "./summarize";
import { transcribe } from "./transcribe";

/** A message sent directly by the app (retry, or the transcriber handing over to the summarizer). */
export interface StepMessage {
  id: string;
  step: Step;
  trigger: Trigger;
  /** The run (or legacy file) this step reads, e.g. the transcribe run a summary is built from. */
  input?: string;
  /** Test-only: the stage to fail at (X-Test-Fail-Stage on the upload). */
  failStage?: string;
}

/** Body of an R2 event notification message (only audio/* uploads use these now). */
interface R2Event {
  object: { key: string };
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Both message shapes, as a StepMessage. Null if it isn't one we handle. */
export function parseMessage(body: unknown): StepMessage | null {
  const direct = body as Partial<StepMessage> | undefined;
  if (direct?.id && (direct.step === "transcribe" || direct.step === "summarize") && direct.trigger) {
    return direct as StepMessage;
  }
  const parsed = parseKey((body as R2Event | undefined)?.object?.key ?? "");
  if (parsed?.stage === "audio") return { id: parsed.id, step: "transcribe", trigger: "upload" };
  // A transcript written by the previous version just before this one was deployed.
  if (parsed?.stage === "transcripts") {
    return { id: parsed.id, step: "summarize", trigger: "upload", input: transcriptKey(parsed.id) };
  }
  return null;
}

export async function handleBatch(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const msg = parseMessage(message.body);
    if (!msg) {
      console.warn(`ignoring message on ${batch.queue}: ${JSON.stringify(message.body).slice(0, 200)}`);
      message.ack();
      continue;
    }

    if (batch.queue === "vm-dlq") {
      await markFailed(env, msg.id, msg.step);
      message.ack();
      continue;
    }

    try {
      if (msg.step === "transcribe") await transcribe(env, msg);
      else await summarize(env, msg);
      message.ack();
    } catch (err) {
      const error = `Attempt ${message.attempts} of the ${msg.step} stage failed: ${describe(err)}`;
      console.error(`${msg.id}: ${error}`);
      // Keep the current status but record the error, so the list shows what's happening.
      const row = await getVoicemail(env.DB, msg.id);
      if (row) await setStatus(env.DB, msg.id, row.status, error);
      message.retry({ delaySeconds: err instanceof ForcedFailure ? 1 : 30 * message.attempts });
    }
  }
}

/** Messages land on the DLQ after max_retries: make the failure visible in the list. */
async function markFailed(env: Env, id: string, step: Step): Promise<void> {
  const row = await getVoicemail(env.DB, id);
  if (!row) return;
  const error = row.error ?? `The ${step} stage failed after all retries`;
  await setStatus(env.DB, id, "failed", error);
  console.error(`${id}: marked failed (${error})`);
}
