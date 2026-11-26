/** Re-run `check` until it returns a truthy value or the timeout elapses. */
export async function eventually<T>(
  description: string,
  timeoutSeconds: number,
  check: () => Promise<T | undefined | null | false>,
  intervalMs = 2000,
): Promise<T> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutSeconds}s waiting for ${description}${last ? `: ${last}` : ""}`);
}
