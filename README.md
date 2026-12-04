# Voicemail transcriber

Record office voicemails on a phone (played on speaker). Each one is transcribed with Whisper, summarized into structured fields by an LLM, and listed for review. It runs entirely on Cloudflare: Workers, R2, Queues, D1 and Workers AI, on a `workers.dev` hostname, protected by a single shared login.

```
phone ──POST /api/voicemails (WAV)──▶ Worker ──D1 row(uploaded)──▶ R2 audio/{id}.wav
R2 audio/*  ──event──▶ queue vm-audio ──▶ transcriber ──▶ R2 runs/{id}/transcribe/…
transcriber ──message──▶ queue vm-transcripts ──▶ summarizer ──▶ R2 runs/{id}/summarize/… + D1 done
both queues ──after 3 retries──▶ vm-dlq ──▶ D1 row marked failed (error shown in the list)
```

### Where things are stored

| Where | What |
|---|---|
| `audio/{id}.wav` (R2) | the recording, written once at upload |
| `runs/{id}/transcribe/{time}-{code}.json` (R2) | every transcript ever made for the voicemail, one file per version |
| `runs/{id}/summarize/{time}-{code}.json` (R2) | every summary, likewise |
| `runs/{id}/{step}/latest.json` (R2) | a copy of the newest version: the only one the app uses |
| `runs/{id}/{step}/failed/…` (R2) | attempts that failed, with the error |
| `voicemails` table (D1) | one row per voicemail: status and the latest summary's fields, for the list |

Each run file records how it was produced: `model`, `params` (summaries from before 2026-12-03 were made with a JSON schema; later ones without), `prompt`, `input` (for a summary, the transcript version it was built from), `trigger` (`upload`, `retry` or `reprocess`), `worker_version`, `source_commit`, `raw_output` (exactly what the model returned), `output` (what the app uses), `duration_ms` and `error`. Retrying or reprocessing adds a new version and never overwrites an old one. Voicemails from before 2026-12-03 were backfilled by `scripts/backfill-runs.sh`; their files have a `backfill` section saying which fields were reconstructed and which are unknown.

To see a voicemail's versions, sign in and open `/api/voicemails/{id}/runs`, or fetch one file with `npx wrangler r2 object get voicemail/runs/{id}/summarize/latest.json --remote --pipe`.

## Prerequisites
- A Cloudflare account. The free plan is enough for typical volunteer volume.
- Node.js 20+, and `npm install` in this directory.
- Terraform 1.6+. With tfenv: `tfenv install 1.17.2 && tfenv use 1.17.2`.

## What manages what

| Managed by | What |
|---|---|
| **Terraform** (`infra/`) | R2 bucket, the 3 queues, D1 database, R2 event notification rule |
| **Wrangler** (`wrangler.jsonc`) | Worker code and pages, bindings, queue producers and consumers, D1 migrations, login secrets |

## 1. One-time manual steps

**a. workers.dev subdomain.** In the Cloudflare dashboard, open **Workers & Pages**. If you've never used Workers, it asks you to pick a `*.workers.dev` subdomain.

**b. Enable R2.** In the dashboard, open **R2 Object Storage** and enable it. Cloudflare asks for a payment method, but the free tier (10 GB of storage) covers thousands of minutes of voicemail. Without this, `terraform apply` fails with *"Please enable R2 through the Cloudflare Dashboard"* (code 10042).

**c. API token for Terraform.** Go to **My Profile → API Tokens → Create Token → Custom token** and give it these account permissions:
- Workers R2 Storage: Edit
- Queues: Edit
- D1: Edit

Save it to `infra/.cloudflare-token` (gitignored). The `infra/tf` wrapper passes it to Terraform only.

> **Don't `export CLOUDFLARE_API_TOKEN` in your shell.** Wrangler would use that token instead of your `wrangler login`, and since it has no Workers permissions, deploys and `secret put` would fail with *"No access to the specified resource"*.

## 2. Create the infrastructure

```sh
cd infra
cp terraform.tfvars.example terraform.tfvars   # fill in account_id and workers_subdomain
./tf init
./tf plan
./tf apply
./tf output -raw d1_database_id                # paste into wrangler.jsonc → d1_databases[0].database_id
cd ..
```

## 3. Deploy

```sh
npm run migrate      # applies migrations/ to the remote D1 database
npm run deploy
```

## 4. Set the login

The app has **one shared username and password** for the office. Sessions last 30 days, and login attempts are limited to 10 per minute per IP.

```sh
npx wrangler secret put AUTH_USERNAME           # e.g. office
npx wrangler secret put AUTH_PASSWORD           # use a long passphrase
openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
```

Secrets take effect immediately, with no redeploy needed. Until all three are set, the app refuses every request.

- **To change the password**, run `npx wrangler secret put AUTH_PASSWORD` again. Everyone is signed out and must sign in with the new one.
- You can also manage these in the dashboard: **Workers & Pages → voicemail → Settings → Variables and Secrets**.

Then point the test suite at it and check:

```sh
cp .env.example .env # BASE_URL=https://voicemail.<sub>.workers.dev, APP_USERNAME, APP_PASSWORD
npm test
```

## 5. Turn on the pipeline

The R2 → queue notification rule is controlled by `pipeline_stages` in `infra/terraform.tfvars`:

```hcl
pipeline_stages = ["audio"]   # audio/* → vm-audio (starts the transcriber)
```

Run `infra/tf apply` after changing it. The summarizer doesn't need a rule: the transcriber sends it a message directly. (`"transcripts"` is a leftover from before run files existed; nothing writes `transcripts/` any more.)

## Using the app

**Record** (`/`, on the phone):
1. Open the app in Chrome on Android and sign in. Tap ⋮ → **Add to Home screen** so it's one tap next time.
2. Play the voicemail on speaker, hold the phone close to the speaker, and tap **Record**. The bar should move with the voice. If it turns red, move the phone a little further away.
3. Tap **Stop** when the message ends. Listen to the preview, then tap **Upload**, or **Discard** to throw it away.
4. If the upload fails (for example, no signal), the recording stays on the phone. Tap **Try again**.

Recordings stop automatically after 15 minutes. The screen stays on while recording.

**Review** (`/list`): urgent voicemails come first, then newest call. Each one shows:
- the caller and a tap-to-call number (extensions dial automatically)
- the summary
- when they called (from the phone's "Received … at …" announcement) and when it was recorded

Tap ▶ to play the recording and read the transcript. The page updates itself while voicemails are still processing.

**If one fails**, it shows the reason and a **Retry** button. Retry reuses the transcript if there is one. Nothing is ever silently dropped, and a retry adds a new version without deleting the old one.

**What the summary fields mean:**

| Field | Rule |
|---|---|
| Caller | Name as given, plus company if stated. Blank if no name was said: never guessed. If the transcript spells the name more than one way ("Kenika" … "Camiga"), the first spelling is shown with "(?)". |
| Summary | One to three sentences for whoever calls back: the animal and what's wrong, what the caller is asking for, and details needed before calling (budget, what they do or don't want done, medications, timing, waitlist or other-location requests). No name, number or "wants a callback" filler. Obvious mishearings are corrected ("diary of yosef" → diarrhea), helped by the clinic's word list in `src/vocabulary.txt` (edit it and release to add words); garbled details are left out. |
| Callback | Only a complete number the caller actually said, as `555-123-4567`, with `x204` for an extension. Never invented or completed. |
| Call time | From the phone system's "Received today/yesterday at …" announcement, which is only accepted at the very start of the transcript or right after the word "received" (so a time the caller mentions is never used; if Whisper drops "today", today is assumed). "Today" is the day it was recorded, in the office timezone (`TIMEZONE` in `wrangler.jsonc`). Shows "Call time unknown" if the recording doesn't include the announcement; the list then sorts by recording time. |
| Urgent | Only if the caller says it's urgent, time-sensitive, or needs action today. |

The model is told these rules, and the code enforces them: a name or number whose words or digits don't appear in the transcript is dropped.

## Costs

For typical volunteer volume this fits in Cloudflare's free allowances:
- **Workers AI:** about 100 "neurons" per 1-minute voicemail (Whisper about 47, plus the summary). The free allocation is 10,000 neurons a day, so about 100 voicemails a day. Beyond that it's about $0.001 per voicemail on the Workers Paid plan.
- **R2:** about 2 MB per minute of audio. The 10 GB free tier holds around 5,000 minutes.
- **D1, Queues, Workers:** well within free limits at this scale.

Usage is shown in the dashboard under **Workers AI** and **R2**.

## Changing the model

The summarizer model is the `LLM_MODEL` variable in `wrangler.jsonc` (currently `@cf/meta/llama-3.3-70b-instruct-fp8-fast`). The prompt asks for a JSON object and the summarizer reads it leniently; it deliberately doesn't use Workers AI's JSON-schema mode, because with it this model left out caller names almost every time. To try another:
1. Change `LLM_MODEL` and run `npm run release`.
2. Run `npm test -- --tags @llm` a few times. The `@llm` scenarios check every field against the test recordings.
3. If accuracy drops, roll back (below).

Pick a model that reliably answers with a single JSON object when asked. A reply with no JSON object in it fails the summary, which is retried and then marked failed.

## Testing

Integration tests are written in Gherkin (`features/*.feature`) and run with [Cucumber.js](https://github.com/cucumber/cucumber-js) against the deployed Worker (`BASE_URL` in `.env`). Scenarios run 4 at a time; the suite signs in once per run through the real login form and the workers share that session. R2 event notifications don't fire in local `wrangler dev`, so the tests need the real thing. Every scenario deletes the voicemails it created.

```sh
npm test               # everything
npm run test:gate      # what a release requires to pass (excludes @wip and @llm)
npm run test:wip       # the slice currently being built
npm test -- --tags @llm   # any cucumber-js options can be passed after --
```

| Feature | Covers |
|---|---|
| `auth.feature` | login, rate-limited form, forged cookies, Basic auth refused |
| `upload.feature` | WAV validation, 30 MB limit, storage, range requests, delete |
| `transcription.feature` | R2 event → Whisper → transcript |
| `summarization.feature` | transcript → summary JSON + D1 row |
| `extraction.feature` (`@llm`) | each summary field against spoken test recordings |
| `failures.feature` | dead-letter → failed, retry from either stage, silence |
| `runs.feature` | run files and their metadata, versions kept on retry, failed attempts, delete |
| `list.feature` | ordering, and the list page in a phone-sized browser |
| `recorder.feature` | recording through Chrome's fake microphone to a finished summary |

The spoken test recordings in `features/fixtures/` are generated by `scripts/make-fixtures.sh` (macOS `say`). Browser scenarios need `npx playwright install chromium` once.

Tags:
- `@smoke`: quick checks
- `@llm`: scenarios that depend on what the summarizer extracts (names, numbers, urgency, summary wording, call time). Failures here point to prompt tuning rather than broken plumbing, so they don't block a release. Gate scenarios must not assert on summarizer output: check run files, statuses, or render whatever the API returns instead. (They may check Whisper's transcript, which has been reproducible.)
- `@wip`: work in progress

An HTML report is written to `reports/cucumber.html`.

## Secret scanning

A [gitleaks](https://github.com/gitleaks/gitleaks) pre-commit hook blocks any commit that contains a secret. It uses gitleaks' built-in rules (Cloudflare tokens, private keys and so on) plus `.gitleaks.toml`, which adds:
- this app's login/session secrets with a value assigned
- `CLOUDFLARE_API_TOKEN=…`
- the secret-holding files themselves (`.env`, `.dev.vars`, `terraform.tfvars`, `*.tfstate`, `infra/.cloudflare-token`), in case one is ever force-added

```sh
brew install gitleaks
scripts/install-hooks.sh     # once per clone: installs .git/hooks/pre-commit
npm run secrets:scan         # scan the whole git history
npm run secrets:scan-files   # scan the working tree (gitignored secret files are expected to show up)
```

For a false positive, add a `gitleaks:allow` comment on that line. Don't use `git commit --no-verify` to push past a real finding: rotate the secret instead.

## Releasing and rolling back

```sh
npm run release
```

This runs the typecheck, applies D1 migrations, deploys, then runs the gating suite. **If the gating suite fails, it automatically rolls back** to the previous Worker version.

To roll back manually, run `npm run rollback` (pick a version) or use the dashboard's **Deployments** tab.

Don't roll back to a version from before run files (`runs/`, released December 2026). Those versions read `transcripts/` and `summaries/`, which newer voicemails don't have.

## Something went wrong (runbook)

**A release broke something.** `npm run release` rolls back automatically when the gate fails. To roll back by hand, run `npm run rollback`, or use **Workers & Pages → voicemail → Deployments**.

**Summaries were bad for a while** (for example, after a prompt or model change):
1. Roll back to the last good version.
2. Re-run the summarizer for everything since the bad release. The transcripts are kept in R2, so nothing needs re-recording, and the bad summaries stay in `runs/` as earlier versions for comparison:
   ```sh
   npm run reprocess -- --since 2026-11-25T18:00:00Z --from summarize          # dry run: lists what it would retry
   npm run reprocess -- --since 2026-11-25T18:00:00Z --from summarize --yes    # do it
   ```
   It skips voicemails still being processed and, unless you pass `--include-recent`, ones uploaded in the last 30 minutes. Those are usually a test run's, so don't reprocess while `npm run release` is still running.
   Use `--from transcribe` to redo transcription too, and `--status failed` to retry only failed voicemails.

**Voicemails stuck on "uploaded" or "transcribing":**
- Check that the R2 notification rule exists: `npx wrangler r2 bucket notification list voicemail` should show `audio/` → `vm-audio`. If not, check `pipeline_stages` in `infra/terraform.tfvars` and run `infra/tf apply`.
- Check `/api/voicemails/{id}/runs` for failed attempts and their errors.
- Watch the Worker live with `npm run tail`.

**Data was damaged** (rows deleted or overwritten): D1 can restore to any minute in the last 7 days on the free plan (30 on paid):
```sh
npx wrangler d1 time-travel info voicemail --timestamp 2026-11-25T18:00:00Z
npx wrangler d1 time-travel restore voicemail --timestamp 2026-11-25T18:00:00Z
```
This replaces the whole database with that moment's copy, so voicemails added since then lose their rows (their R2 files stay).

**Locked out.** After 10 wrong attempts in a minute, logins are refused for that minute, even with the right password. Wait and try again. To change the password, run `npx wrangler secret put AUTH_PASSWORD` (this signs everyone out).

**Schema changes.** Migrations in `migrations/` must be additive (new tables or columns only), so a rollback always runs against a compatible database.

