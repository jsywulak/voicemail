// The test session cookie, shared by all parallel Cucumber workers.
// scripts/cucumber.sh runs this file once (signing in through the real,
// rate-limited login form) before starting Cucumber; workers read the file.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SESSION_FILE = new URL("../../.test-session", import.meta.url);

if (existsSync(".env")) process.loadEnvFile(".env");

export async function login(baseUrl: string): Promise<string> {
  const { APP_USERNAME: username, APP_PASSWORD: password } = process.env;
  if (!username || !password) throw new Error("APP_USERNAME / APP_PASSWORD are not set (see .env.example)");
  const res = await fetch(baseUrl + "/login", {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({ username, password, next: "/" }),
  });
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (!cookie?.startsWith("vm_session=")) {
    throw new Error(`Test login failed: ${res.status} ${res.headers.get("location") ?? ""}`);
  }
  return cookie;
}

/** The cookie written by the pre-run login, if it was for this BASE_URL. */
export function readSession(baseUrl: string): string | undefined {
  if (!existsSync(SESSION_FILE)) return;
  const saved = JSON.parse(readFileSync(SESSION_FILE, "utf8"));
  return saved.baseUrl === baseUrl ? saved.cookie : undefined;
}

// Run directly: sign in and save the cookie for this run's workers.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const baseUrl = (process.env.BASE_URL ?? "").replace(/\/$/, "");
  if (!baseUrl || baseUrl.includes("<")) throw new Error("BASE_URL is not set in .env");
  const cookie = await login(baseUrl);
  writeFileSync(SESSION_FILE, JSON.stringify({ baseUrl, cookie }), { mode: 0o600 });
}
