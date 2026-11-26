import { World, setWorldConstructor, type IWorldOptions } from "@cucumber/cucumber";
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

export interface ApiResponse {
  status: number;
  headers: Headers;
  body: Buffer;
  text: string;
  json: any;
}

export interface RequestOptions {
  body?: BodyInit;
  headers?: Record<string, string>;
}

let session: Promise<string> | undefined;

/**
 * Sign in once per test run through the real login form (which is rate
 * limited to 10 attempts per minute) and share the cookie across scenarios.
 */
function sharedSession(baseUrl: string): Promise<string> {
  session ??= (async () => {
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
  })();
  return session;
}

export class VoicemailWorld extends World {
  readonly baseUrl: string;
  authenticated = true;
  response?: ApiResponse;
  /** Voicemail ids created by this scenario; deleted in the After hook. */
  createdIds: string[] = [];
  /** Named values a scenario wants to remember (e.g. "the voicemail"). */
  vars: Record<string, any> = {};

  constructor(options: IWorldOptions) {
    super(options);
    const base = process.env.BASE_URL;
    if (!base) throw new Error("BASE_URL is not set (see .env.example)");
    if (base.includes("<")) throw new Error(`BASE_URL in .env is still the placeholder (${base}); set it to your workers.dev URL`);
    this.baseUrl = base.replace(/\/$/, "");
  }

  /** Session cookie for the shared login (APP_USERNAME / APP_PASSWORD in .env). */
  async authHeaders(): Promise<Record<string, string>> {
    return { cookie: await sharedSession(this.baseUrl) };
  }

  /** Make a request without touching this.response (used by polling and cleanup). */
  async request(method: string, path: string, opts: RequestOptions = {}): Promise<ApiResponse> {
    const auth = this.authenticated ? await this.authHeaders() : {};
    const res = await fetch(this.baseUrl + path, {
      method,
      body: opts.body,
      redirect: "manual",
      headers: { ...auth, ...opts.headers },
    });
    const body = Buffer.from(await res.arrayBuffer());
    const text = body.toString("utf8");
    let json: any;
    if ((res.headers.get("content-type") ?? "").includes("application/json")) {
      try { json = JSON.parse(text); } catch { /* leave undefined */ }
    }
    return { status: res.status, headers: res.headers, body, text, json };
  }

  async send(method: string, path: string, opts: RequestOptions = {}): Promise<ApiResponse> {
    this.response = await this.request(method, path, opts);
    return this.response;
  }

  lastResponse(): ApiResponse {
    if (!this.response) throw new Error("No request has been made yet");
    return this.response;
  }
}

setWorldConstructor(VoicemailWorld);
