#!/usr/bin/env bash
# One-off backfill: copy the 10 legacy pipeline
# outputs (transcripts/{id}.txt, summaries/{id}.json) into the runs/ layout, wrapped
# with the metadata we know. A pure file transformation: R2 reads and writes only.
# The legacy files are left in place so a rollback still finds them.
#
#   scripts/backfill-runs.sh --out <dir>   # dry run: writes the run files locally
#   scripts/backfill-runs.sh --write       # writes them to the real R2 bucket
#
# Each run is also written as runs/{id}/{step}/latest.json, the copy the app reads.
# Re-running --write overwrites the same keys with the same content (only backfill.at changes).
# Needs: npx wrangler (logged in), jq.
#
# Provenance: every one of these outputs was written by Worker version 40a8593d
# (deployed 2026-11-26T03:52:13Z), built from commit 0cb1a76.
set -euo pipefail

BUCKET=voicemail
SOURCE_COMMIT=0cb1a76
WORKER_VERSION=40a8593d-3cf6-4c1a-9c9d-8828101603de
WHISPER_MODEL=@cf/openai/whisper-large-v3-turbo
LLM_MODEL=@cf/meta/llama-3.3-70b-instruct-fp8-fast

# voicemail id, when transcripts/{id}.txt was written, when summaries/{id}.json was written
VOICEMAILS=(
  "38282afa-cb43-4286-b615-ff22e6db1d10 2026-11-26T04:00:35.357Z 2026-11-26T04:00:38.282Z"
  "b127f098-afd0-4383-b3a4-5bbfe01a01df 2026-12-02T13:03:12.070Z 2026-12-02T13:03:15.502Z"
  "c7670bfd-7b96-4684-8f8a-962c19f5e2f3 2026-12-02T13:12:35.598Z 2026-12-02T13:12:38.546Z"
  "6871fd33-f62f-43c2-892f-580a5fcfc89c 2026-12-02T13:15:16.501Z 2026-12-02T13:15:26.302Z"
  "2c582b1e-00bf-4471-ac4f-1eee9b96a75f 2026-12-02T13:20:40.163Z 2026-12-02T13:20:43.058Z"
  "ce2459b9-c194-4894-84f3-268af1a05d80 2026-12-02T13:22:53.754Z 2026-12-02T13:22:58.362Z"
  "7e3e2f8e-606c-4b7b-aa96-4a2c4f22314b 2026-12-02T13:25:57.997Z 2026-12-02T13:26:04.258Z"
  "7b37e87d-6953-4f60-90a7-8e39d9852d4d 2026-12-02T13:33:26.685Z 2026-12-02T13:33:34.572Z"
  "bb2a2a6c-5be4-458b-8e59-061cb9969dc5 2026-12-02T13:48:12.964Z 2026-12-02T13:48:15.481Z"
  "9fb14363-f3ea-4855-92cd-c483c7cdd307 2026-12-02T13:56:59.613Z 2026-12-02T13:57:02.293Z"
)

WHISPER_PARAMS='{"language":"en","vad_filter":true,"condition_on_previous_text":false}'
LLM_PARAMS='{"temperature":0,"max_tokens":400,"response_format":{"type":"json_schema","json_schema":{"type":"object","properties":{"caller_name":{"type":["string","null"]},"callback_number":{"type":["string","null"]},"date":{"type":["string","null"]},"time":{"type":["string","null"]},"summary":{"type":"string"},"urgent":{"type":"boolean"}},"required":["caller_name","callback_number","date","time","summary","urgent"]}}}'

# SYSTEM_PROMPT from src/summarize.ts at 0cb1a76. (read, not $(cat <<EOF), because
# macOS's bash 3.2 can't parse apostrophes in a heredoc inside $(...).)
IFS= read -r -d '' SYSTEM_PROMPT <<'EOF' || true
You extract details from office voicemail transcripts. Reply with a single JSON object and nothing else.

Fields:
- caller_name: the caller's name exactly as they said it. If they state their company, append it after a comma, e.g. "Dana Whitfield, Acme Plumbing". null if they don't say their name. Never guess or invent a name.
- callback_number: the phone number they want a call back on, exactly as spoken, formatted like 555-123-4567. Add an extension as " x204". null if no complete number is given. Never invent, guess or complete digits: if the number is cut off or incomplete, use null.
- date: a specific date the caller mentions (an appointment, visit or deadline) as YYYY-MM-DD, taken from the calendar provided. "Tomorrow" and weekday names must be looked up in that calendar. null if no specific day is mentioned (e.g. "later this week", "soon").
- time: a specific time the caller mentions, as HH:MM in 24-hour time ("3 PM" is "15:00", "10:30 in the morning" is "10:30"). null if none.
- summary: what the caller wants, in under 20 words. Do not include the caller's name.
- urgent: true only if the caller says it is urgent, an emergency, time-sensitive, or needs action today. Otherwise false.
EOF
SYSTEM_PROMPT=${SYSTEM_PROMPT%$'\n'}

PARAMS_NOTE="params are the configured json_schema path; when JSON mode fails, production retries without response_format, and which path ran was not recorded"

usage() { echo "usage: $0 --out <dir> | --write" >&2; exit 1; }
OUT=""
case "${1:-}" in
  --out) [[ -n "${2:-}" ]] || usage; OUT=$2 ;;
  --write) ;;
  *) usage ;;
esac

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# 2026-12-02T13:14:05.123Z → 2026-12-02T131405Z
compact() { echo "$1" | sed -E 's/\.[0-9]+Z$/Z/; s/://g'; }

fetch() { npx wrangler r2 object get "$BUCKET/$1" --remote --pipe 2>/dev/null > "$2"; }

save() { # key, local file
  if [[ -n "$OUT" ]]; then
    mkdir -p "$OUT/$(dirname "$1")"
    cp "$2" "$OUT/$1"
  else
    npx wrangler r2 object put "$BUCKET/$1" --remote --file "$2" --content-type application/json >/dev/null
  fi
  echo "  $1"
}

save_run() { # key, local run file: the versioned file (with its own key), then latest.json
  jq --arg key "$1" '{key: $key} + .' "$2" > "$WORK/keyed.json"
  save "$1" "$WORK/keyed.json"
  save "$(dirname "$1")/latest.json" "$WORK/keyed.json"
}

NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# Shared fields, given: id, step, created_at, legacy key, notes (JSON array).
base() {
  jq -n --arg id "$1" --arg step "$2" --arg at "$3" --arg from "$4" --argjson notes "$5" \
    --arg wv "$WORKER_VERSION" --arg sc "$SOURCE_COMMIT" --arg now "$NOW" '{
      voicemail_id: $id, step: $step, created_at: $at, trigger: "unknown", applied: true,
      experiment: null, worker_version: $wv, source_commit: $sc, error: null, duration_ms: null,
      backfill: { from: $from, at: $now,
                  unknown: ["trigger", "duration_ms", "raw_output", "earlier failed attempts"],
                  notes: $notes } }'
}

for entry in "${VOICEMAILS[@]}"; do
  read -r id t_at s_at <<< "$entry"
  echo "$id"

  t_key="runs/$id/transcribe/$(compact "$t_at").json"
  fetch "transcripts/$id.txt" "$WORK/transcript.txt"
  base "$id" transcribe "$t_at" "transcripts/$id.txt" '[]' \
    | jq --arg input "audio/$id.wav" --arg model "$WHISPER_MODEL" --argjson params "$WHISPER_PARAMS" \
         --rawfile output "$WORK/transcript.txt" \
         '. + { input: $input, model: $model, params: $params, prompt: null, raw_output: null, output: $output }' \
    > "$WORK/run.json"
  save_run "$t_key" "$WORK/run.json"

  s_key="runs/$id/summarize/$(compact "$s_at").json"
  fetch "summaries/$id.json" "$WORK/summary.json"
  base "$id" summarize "$s_at" "summaries/$id.json" "$(jq -n --arg n "$PARAMS_NOTE" '[$n]')" \
    | jq --arg input "$t_key" --arg model "$LLM_MODEL" --argjson params "$LLM_PARAMS" \
         --arg prompt "$SYSTEM_PROMPT" --slurpfile output "$WORK/summary.json" \
         '. + { input: $input, model: $model, params: $params, prompt: $prompt, raw_output: null, output: $output[0] }' \
    > "$WORK/run.json"
  save_run "$s_key" "$WORK/run.json"
done

echo
if [[ -n "$OUT" ]]; then echo "DRY RUN → $OUT"; else echo "Wrote ${#VOICEMAILS[@]} voicemails' run files to R2"; fi
