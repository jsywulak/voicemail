// Replay a pipeline stage for many voicemails, e.g. after rolling back a bad prompt.
//
//   npm run reprocess -- --since 2026-11-25T18:00:00Z [--from summarize|transcribe] [--status done|failed] [--yes]
//
// Without --yes it only lists what it would retry. Uses BASE_URL / APP_USERNAME /
// APP_PASSWORD from .env, and the same retry endpoint as the list page's Retry button.
import { parseArgs } from "node:util";
import { login } from "../features/support/session.ts";

const { values: opts } = parseArgs({
  options: {
    since: { type: "string" },
    from: { type: "string" },
    status: { type: "string" },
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
const targets = voicemails.filter(
  (v) => Date.parse(v.created_at) >= since && (!opts.status || v.status === opts.status),
);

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
