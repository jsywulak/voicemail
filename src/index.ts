import { handleApi, json } from "./api";
import { handleLogin, handleLogout, isAuthenticated, isPublicPath } from "./auth";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/login" && request.method === "POST") return handleLogin(request, env);
    if (pathname === "/logout" && request.method === "POST") return handleLogout();

    if (!isPublicPath(pathname) && !(await isAuthenticated(env, request))) {
      if (pathname.startsWith("/api/")) return json({ error: "unauthorized" }, 401);
      const next = encodeURIComponent(pathname + url.search);
      return new Response(null, { status: 302, headers: { location: `/login?next=${next}` } });
    }

    if (pathname.startsWith("/api/")) return handleApi(request, env, url);
    return env.ASSETS.fetch(request);
  },

  async queue(batch): Promise<void> {
    // Pipeline stages are implemented in later slices; no notification rules exist yet.
    console.warn(`unhandled batch from ${batch.queue}`);
    batch.retryAll({ delaySeconds: 60 });
  },
} satisfies ExportedHandler<Env>;
