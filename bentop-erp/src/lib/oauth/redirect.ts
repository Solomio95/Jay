/**
 * Rules for the redirect URIs an AI app may register.
 *
 * Only hosts on the allowlist (OAUTH_ALLOWED_REDIRECT_HOSTS, default chatgpt.com)
 * are accepted, so a stranger can't register a look-alike "ChatGPT" app that sends
 * approved codes to their own server. Plain http is allowed only for localhost,
 * and only when localhost is on the allowlist (for testing).
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type RedirectCheck = { ok: true; uri: string } | { ok: false; reason: string };

function hostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return allowedHosts.some((allowed) => {
    const a = allowed.toLowerCase();
    if (a === "localhost" && LOOPBACK_HOSTS.has(host)) return true;
    return host === a || host.endsWith(`.${a}`);
  });
}

export function checkRedirectUri(raw: unknown, allowedHosts: readonly string[]): RedirectCheck {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) {
    return { ok: false, reason: "redirect_uri must be a non-empty string" };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: `Invalid redirect_uri: ${raw}` };
  }

  if (url.hash) {
    return { ok: false, reason: "redirect_uri must not contain a fragment" };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "redirect_uri must not contain credentials" };
  }

  const isLoopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    return { ok: false, reason: "redirect_uri must use https (http is allowed only for localhost)" };
  }

  if (!hostAllowed(url.hostname, allowedHosts)) {
    return {
      ok: false,
      reason: `redirect_uri host ${url.hostname} is not allowed. An admin can add it to OAUTH_ALLOWED_REDIRECT_HOSTS.`,
    };
  }

  return { ok: true, uri: raw };
}

/** Builds the URL the browser is sent back to, keeping any query the app registered. */
export function buildRedirect(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

/** Only same-site relative paths may be used after login (no //host or /\host tricks). */
export function safeCallbackPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}
