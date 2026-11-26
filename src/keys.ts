const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isValidId = (id: string) => UUID.test(id);

export const audioKey = (id: string) => `audio/${id}.wav`;
export const transcriptKey = (id: string) => `transcripts/${id}.txt`;
export const summaryKey = (id: string) => `summaries/${id}.json`;
export const allKeys = (id: string) => [audioKey(id), transcriptKey(id), summaryKey(id)];

export type Stage = "audio" | "transcripts" | "summaries";
const KEY = /^(audio|transcripts|summaries)\/([0-9a-f-]{36})\.(wav|txt|json)$/;

/** Parse an R2 key like `audio/{id}.wav` into its stage and voicemail id. */
export function parseKey(key: string): { stage: Stage; id: string } | null {
  const m = KEY.exec(key);
  if (!m || !isValidId(m[2])) return null;
  return { stage: m[1] as Stage, id: m[2] };
}
