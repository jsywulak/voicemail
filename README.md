# Voicemail transcriber

Record office voicemails on a phone (played on speaker). Each one is transcribed with Whisper, summarized into structured fields by an LLM, and listed for review. It runs entirely on Cloudflare: Workers, R2, Queues, D1 and Workers AI, on a `workers.dev` hostname, protected by a single shared login.

```
phone ──POST /api/voicemails (WAV)──▶ Worker ──D1 row(uploaded)──▶ R2 audio/{id}.wav
R2 audio/*        ──event──▶ queue vm-audio       ──▶ transcriber ──▶ R2 transcripts/{id}.txt
R2 transcripts/*  ──event──▶ queue vm-transcripts ──▶ summarizer  ──▶ R2 summaries/{id}.json + D1 done
both queues ──after 3 retries──▶ vm-dlq ──▶ D1 row marked failed (error shown in the list)
```

## Prerequisites
- A Cloudflare account. The free plan is enough for typical volunteer volume.
- Node.js 20+, and `npm install` in this directory.
- Terraform 1.6+. With tfenv: `tfenv install 1.17.2 && tfenv use 1.17.2`.

## What manages what

| Managed by | What |
|---|---|
| **Terraform** (`infra/`) | R2 bucket, the 3 queues, D1 database, R2 event notification rules |
| **Wrangler** (`wrangler.jsonc`) | Worker code and pages, bindings, queue consumers, D1 migrations, login secrets |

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

The R2 → queue notification rules are controlled by `pipeline_stages` in `infra/terraform.tfvars`:

```hcl
pipeline_stages = ["audio", "transcripts"]   # audio/* → vm-audio, transcripts/* → vm-transcripts
```

Run `infra/tf apply` after changing it. There's deliberately no rule for `summaries/`.

## Testing

Integration tests are written in Gherkin (`features/*.feature`) and run with [Cucumber.js](https://github.com/cucumber/cucumber-js) against the deployed Worker (`BASE_URL` in `.env`). Scenarios run 4 at a time; the suite signs in once per run through the real login form and the workers share that session. R2 event notifications don't fire in local `wrangler dev`, so the tests need the real thing. Every scenario deletes the voicemails it created.

```sh
npm test               # everything
npm run test:gate      # what a release requires to pass (excludes @wip and @llm)
npm run test:wip       # the slice currently being built
```

Tags:
- `@smoke`: quick checks
- `@llm`: scenarios that depend on model output. Failures here point to prompt tuning rather than broken plumbing, so they don't block a release.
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

<!-- Further sections (using the app, costs, changing the model, runbook) are added as the build progresses. -->
