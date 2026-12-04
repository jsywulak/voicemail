-- When the caller actually phoned, from the phone system's "Received today/yesterday
-- at …" announcement (ISO 8601 UTC). NULL when the recording doesn't include it;
-- created_at stays the recording/upload time. Additive only (see README: rollback).
ALTER TABLE voicemails ADD COLUMN called_at TEXT;

-- The list sorts by call time, falling back to the recording time.
CREATE INDEX voicemails_list_order_called ON voicemails (urgent DESC, COALESCE(called_at, created_at) DESC);
