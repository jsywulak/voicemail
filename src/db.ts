import type { Summary } from "./normalize";

export type Status = "uploaded" | "transcribing" | "summarizing" | "done" | "failed";

export interface Voicemail {
  id: string;
  created_at: string; // recording/upload time
  called_at: string | null; // when the caller phoned, if the recording announced it
  updated_at: string;
  status: Status;
  error: string | null;
  duration_seconds: number | null;
  caller_name: string | null;
  callback_number: string | null;
  date: string | null;
  time: string | null;
  summary: string | null;
  urgent: boolean;
}

type Row = Omit<Voicemail, "urgent"> & { urgent: number };
const fromRow = (r: Row): Voicemail => ({ ...r, urgent: r.urgent === 1 });
const now = () => new Date().toISOString();

export async function insertVoicemail(db: D1Database, id: string, durationSeconds: number): Promise<void> {
  const ts = now();
  await db
    .prepare(
      "INSERT INTO voicemails (id, created_at, updated_at, status, duration_seconds) VALUES (?, ?, ?, 'uploaded', ?)",
    )
    .bind(id, ts, ts, durationSeconds)
    .run();
}

export async function getVoicemail(db: D1Database, id: string): Promise<Voicemail | null> {
  const row = await db.prepare("SELECT * FROM voicemails WHERE id = ?").bind(id).first<Row>();
  return row ? fromRow(row) : null;
}

export async function listVoicemails(db: D1Database): Promise<Voicemail[]> {
  const { results } = await db
    .prepare("SELECT * FROM voicemails ORDER BY urgent DESC, COALESCE(called_at, created_at) DESC LIMIT 500")
    .all<Row>();
  return results.map(fromRow);
}

export async function setStatus(db: D1Database, id: string, status: Status, error: string | null = null): Promise<void> {
  await db
    .prepare("UPDATE voicemails SET status = ?, error = ?, updated_at = ? WHERE id = ?")
    .bind(status, error, now(), id)
    .run();
}

export async function deleteVoicemail(db: D1Database, id: string): Promise<boolean> {
  const { meta } = await db.prepare("DELETE FROM voicemails WHERE id = ?").bind(id).run();
  return meta.changes > 0;
}

export async function saveSummary(
  db: D1Database,
  id: string,
  s: Summary,
): Promise<void> {
  await db
    .prepare(
      `UPDATE voicemails
         SET status = 'done', error = NULL, updated_at = ?,
             called_at = ?, caller_name = ?, callback_number = ?, date = ?, time = ?, summary = ?, urgent = ?
       WHERE id = ?`,
    )
    .bind(now(), s.called_at, s.caller_name, s.callback_number, s.date, s.time, s.summary, s.urgent ? 1 : 0, id)
    .run();
}
