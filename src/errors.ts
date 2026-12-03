/** Pipeline stages a test upload can force to fail (X-Test-Fail-Stage header). */
export const FAILABLE_STAGES = ["transcribe", "summarize"] as const;
export type FailableStage = (typeof FAILABLE_STAGES)[number];

/** A failure requested by a test upload. Retried quickly so scenarios run in seconds. */
export class ForcedFailure extends Error {
  constructor(stage: FailableStage) {
    super(`Forced failure in the ${stage} stage (test upload)`);
  }
}

/**
 * Throw if a test upload asked to fail at `stage`. The flag starts on the uploaded audio
 * and travels with the pipeline's queue messages; a retry doesn't carry it.
 */
export function failIfForced(failStage: string | undefined, stage: FailableStage): void {
  if (failStage === stage) throw new ForcedFailure(stage);
}
