import { After, setDefaultTimeout } from "@cucumber/cucumber";
import type { VoicemailWorld } from "./world.ts";

// Pipeline scenarios wait on queues + Workers AI.
setDefaultTimeout(180_000);

After(async function (this: VoicemailWorld) {
  this.authenticated = true;
  for (const id of this.createdIds) {
    const res = await this.request("DELETE", `/api/voicemails/${id}`);
    if (res.status >= 400 && res.status !== 404) {
      console.warn(`cleanup of ${id} failed: ${res.status} ${res.text}`);
    }
  }
});
