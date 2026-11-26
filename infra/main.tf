locals {
  hostname = "${var.worker_name}.${var.workers_subdomain}.workers.dev"

  # Stage → (R2 prefix, queue). No rule for summaries/: nothing consumes them.
  stages = {
    audio       = { prefix = "audio/", queue = cloudflare_queue.audio }
    transcripts = { prefix = "transcripts/", queue = cloudflare_queue.transcripts }
  }
}

# ── Storage and queues ───────────────────────────────────────────────────────

resource "cloudflare_r2_bucket" "voicemail" {
  account_id = var.account_id
  name       = "voicemail"
}

resource "cloudflare_d1_database" "voicemail" {
  account_id = var.account_id
  name       = "voicemail"
  # Set explicitly to match the server default; leaving it unset makes every
  # plan show a spurious in-place update.
  read_replication = { mode = "disabled" }
}

resource "cloudflare_queue" "audio" {
  account_id = var.account_id
  queue_name = "vm-audio"
}

resource "cloudflare_queue" "transcripts" {
  account_id = var.account_id
  queue_name = "vm-transcripts"
}

resource "cloudflare_queue" "dlq" {
  account_id = var.account_id
  queue_name = "vm-dlq"
}

# Queue *consumers* are not managed here: `wrangler deploy` attaches them from wrangler.jsonc.

resource "cloudflare_r2_bucket_event_notification" "stage" {
  for_each = { for s in var.pipeline_stages : s => local.stages[s] }

  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.voicemail.name
  queue_id    = each.value.queue.queue_id
  rules = [{
    actions     = ["PutObject", "CopyObject", "CompleteMultipartUpload"]
    prefix      = each.value.prefix
    description = "voicemail ${each.key} stage"
  }]
}
