/* ---------------------------------------------------------
 * url-safety.ts — sanitasi callbackUrl agar tidak membuka
 * open-redirect ke origin eksternal saat login.
 * ------------------------------------------------------- */

const BLOCKED_AUTH_PATHS = new Set(["/login", "/register"]);

export function sanitizeCallbackUrl(
  raw: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  // Tolak skema eksplisit, protocol-relative URL (//), backslash, atau karakter kontrol
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "http://netsim.internal");
    if (parsed.origin !== "http://netsim.internal") {
      return fallback;
    }
    if (BLOCKED_AUTH_PATHS.has(parsed.pathname)) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
