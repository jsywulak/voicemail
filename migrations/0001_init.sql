-- One row per voicemail. Migrations must stay additive (see README: rollback).
CREATE TABLE voicemails (
  id               TEXT PRIMARY KEY,
  created_at       TEXT NOT NULL,              -- ISO 8601 UTC, upload time
  updated_at       TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('uploaded', 'transcribing', 'summarizing', 'done', 'failed')),
  error            TEXT,
  duration_seconds REAL,
  caller_name      TEXT,
  callback_number  TEXT,
  date             TEXT,                       -- unused since 2026-12-03 (was: YYYY-MM-DD mentioned by the caller)
  time             TEXT,                       -- unused since 2026-12-03 (was: HH:MM mentioned by the caller)
  summary          TEXT,
  urgent           INTEGER NOT NULL DEFAULT 0  -- 0/1
);

CREATE INDEX voicemails_list_order ON voicemails (urgent DESC, created_at DESC);
