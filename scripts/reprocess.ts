// Replay a pipeline stage for many voicemails, e.g. after rolling back a bad prompt.
//
//   npm run reprocess -- --since 2026-11-25T18:00:00Z [--from summarize|transcribe] [--status done|failed] [--include-recent] [--yes]
//
// Without --yes it only lists what it would retry. Voicemails still being processed
// are always skipped, and so are ones uploaded in the last RECENT_MINUTES unless you
// pass --include-recent: those are usually a test run's voicemails (e.g. a release's
// test suite still running), and retrying them breaks the scenarios using them.
// Uses BASE_URL / APP_USERNAME / APP_PASSWORD from .env, and the same retry endpoint
// as the list page's Retry button.
import { parseArgs } from "node:util";
import { login } from "../features/support/session.ts";

const { values: opts } = parseArgs({
  options: {
    since: { type: "string" },
    from: { type: "string" },
    status: { type: "string" },
    "include-recent": { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});

const since = opts.since ? Date.parse(opts.since) : NaN;
if (Number.isNaN(since)) {
  console.error("--since is required, as an ISO time, e.g. --since 2026-11-25T18:00:00Z");
  process.exit(1);
}
if (opts.from && !["summarize", "transcribe"].includes(opts.from)) {
  console.error('--from must be "summarize" or "transcribe" (omit it to let each voicemail pick)');
  process.exit(1);
}

const baseUrl = (process.env.BASE_URL ?? "").replace(/\/$/, "");
const cookie = await login(baseUrl);
const call = (path: string, init: RequestInit = {}) =>
  fetch(baseUrl + path, { ...init, headers: { cookie, ...(init.headers ?? {}) } });

const { voicemails } = (await (await call("/api/voicemails")).json()) as {
  voicemails: { id: string; created_at: string; status: string; caller_name: string | null; summary: string | null }[];
};
const RECENT_MINUTES = 30;
const IN_PROGRESS = new Set(["uploaded", "transcribing", "summarizing"]);
const recentCutoff = Date.now() - RECENT_MINUTES * 60_000;
const matching = voicemails.filter(
  (v) => Date.parse(v.created_at) >= since && (!opts.status || v.status === opts.status),
);
const skipReason = (v: (typeof voicemails)[number]) =>
  IN_PROGRESS.has(v.status) ? "still processing"
  : !opts["include-recent"] && Date.parse(v.created_at) > recentCutoff ? `uploaded in the last ${RECENT_MINUTES} min (--include-recent to retry)`
  : null;
const skipped = matching.filter(skipReason);
const targets = matching.filter((v) => !skipReason(v));
for (const v of skipped) console.log(`  skipping ${v.id}: ${skipReason(v)}`);

console.log(`${targets.length} voicemail(s) since ${new Date(since).toISOString()}${opts.status ? ` with status ${opts.status}` : ""}:`);
for (const v of targets) console.log(`  ${v.created_at}  ${v.status.padEnd(12)} ${v.id}  ${v.caller_name ?? ""}`);
if (!opts.yes) {
  console.log(`\nDry run. Re-run with --yes to retry ${opts.from ? `from the ${opts.from} stage` : "each from its best stage"}.`);
  process.exit(0);
}

let failed = 0;
for (const v of targets) {
  // trigger=reprocess labels the new run files, so they can be told apart from Retry clicks.
  const query = new URLSearchParams({ trigger: "reprocess", ...(opts.from ? { from: opts.from } : {}) });
  const res = await call(`/api/voicemails/${v.id}/retry?${query}`, { method: "POST" });
  const body = await res.text();
  if (res.status !== 202) failed++;
  console.log(`${res.status === 202 ? "✓" : "✗"} ${v.id} ${res.status} ${body}`);
}
console.log(`\n${targets.length - failed} queued for reprocessing, ${failed} failed. Watch progress on /list.`);
process.exit(failed ? 1 : 0);
