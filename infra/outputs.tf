output "app_url" {
  value = "https://${local.hostname}"
}

output "d1_database_id" {
  description = "Paste into wrangler.jsonc → d1_databases[0].database_id."
  value       = cloudflare_d1_database.voicemail.uuid
}
