// Single shared login: a rate-limited login form sets a signed session cookie.
// Scripts and the test suite sign in through the same form.
//
// Secrets (wrangler secret put): AUTH_USERNAME, AUTH_PASSWORD, SESSION_SECRET.
// The session signature also covers AUTH_PASSWORD, so changing the password
// signs everyone out.

const COOKIE = "vm_session";
const SESSION_DAYS = 30;
const enc = new TextEncoder();

/** Paths reachable without logging in (the login page and what it needs). */
const PUBLIC_PATHS = new Set(["/login", "/style.css", "/favicon.ico"]);

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname);
}

async function sha256(value: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", enc.encode(value));
}

/** Constant-time string comparison (hash first so lengths always match). */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

function base64url(buf: ArrayBuffer): string {
  let s = "";
  for (const byte of new Uint8Array(buf)) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(env: Env, expires: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${expires}|${env.AUTH_PASSWORD}`));
  return base64url(mac);
}

function assertConfigured(env: Env): void {
  if (!env.AUTH_USERNAME || !env.AUTH_PASSWORD || !env.SESSION_SECRET) {
    throw new Error("Auth secrets are not set (AUTH_USERNAME, AUTH_PASSWORD, SESSION_SECRET)");
  }
}

export async function checkCredentials(env: Env, username: string, password: string): Promise<boolean> {
  assertConfigured(env);
  const [u, p] = await Promise.all([safeEqual(username, env.AUTH_USERNAME), safeEqual(password, env.AUTH_PASSWORD)]);
  return u && p;
}

function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
}

async function validSession(env: Env, request: Request): Promise<boolean> {
  const value = readCookie(request, COOKIE);
  if (!value) return false;
  const [expStr, mac] = value.split(".");
  const expires = Number(expStr);
  if (!mac || !Number.isFinite(expires) || expires < Date.now() / 1000) return false;
  return safeEqual(mac, await sign(env, expires));
}

export async function isAuthenticated(env: Env, request: Request): Promise<boolean> {
  assertConfigured(env);
  return validSession(env, request);
}

export async function sessionCookie(env: Env): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const value = `${expires}.${await sign(env, expires)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export const clearedCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** Only allow redirecting back to a local path (no open redirects). */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

/** POST /login (form submit from public/login.html). */
export async function handleLogin(request: Request, env: Env): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const form = await request.formData();
  const next = safeNext(form.get("next") as string | null);
  const back = (error: string) =>
    new Response(null, {
      status: 303,
      headers: { location: `/login?error=${error}&next=${encodeURIComponent(next)}` },
    });

  const { success } = await env.LOGIN_LIMITER.limit({ key: ip });
  if (!success) return back("rate");

  const ok = await checkCredentials(env, String(form.get("username") ?? ""), String(form.get("password") ?? ""));
  if (!ok) return back("invalid");

  return new Response(null, { status: 303, headers: { location: next, "set-cookie": await sessionCookie(env) } });
}

export function handleLogout(): Response {
  return new Response(null, { status: 303, headers: { location: "/login", "set-cookie": clearedCookie } });
}
