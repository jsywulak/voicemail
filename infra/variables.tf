variable "account_id" {
  description = "Cloudflare account ID (shown by `npx wrangler whoami`)."
  type        = string
}

variable "workers_subdomain" {
  description = "Your workers.dev subdomain: the <sub> in voicemail.<sub>.workers.dev."
  type        = string
}

variable "worker_name" {
  description = "Must match `name` in wrangler.jsonc."
  type        = string
  default     = "voicemail"
}

variable "pipeline_stages" {
  description = "Which R2 event notification rules are on. Enabled one at a time while building: audio (transcriber), transcripts (summarizer)."
  type        = set(string)
  default     = []
  validation {
    condition     = alltrue([for s in var.pipeline_stages : contains(["audio", "transcripts"], s)])
    error_message = "pipeline_stages may only contain \"audio\" and \"transcripts\"."
  }
}
