/** Base64-encode bytes without building one giant argument list. */
export function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  const chunk = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < view.length; i += chunk) {
    parts.push(String.fromCharCode(...view.subarray(i, i + chunk)));
  }
  return btoa(parts.join(""));
}
