/**
 * Settings for letting AI apps (ChatGPT first) sign in to the ERP with OAuth 2.1.
 *
 * The issuer is the public address of the ERP (AUTH_URL), not the address the
 * request came in on: behind the Cloudflare tunnel the app only sees localhost.
 */

export const OAUTH_SCOPES = {
  "erp.read": "Read ERP data (stock, products, orders, reports). Cannot change anything.",
} as const;

export type OAuthScope = keyof typeof OAUTH_SCOPES;

export const DEFAULT_SCOPE: OAuthScope = "erp.read";

export const AUTH_CODE_TTL_SECONDS = 5 * 60;
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Where ChatGPT lands after approval; hosts not on this list can't register. */
const DEFAULT_ALLOWED_REDIRECT_HOSTS = ["chatgpt.com"];

export function getIssuer(fallbackOrigin?: string): string {
  const configured = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
  const issuer = configured || fallbackOrigin;
  if (!issuer) {
    throw new Error("AUTH_URL must be set to use AI app sign-in");
  }
  return issuer.replace(/\/+$/, "");
}

/** The protected resource (the ERP's MCP endpoint) that tokens are bound to. */
export function getResourceUrl(fallbackOrigin?: string): string {
  return `${getIssuer(fallbackOrigin)}/api/mcp`;
}

export function getProtectedResourceMetadataUrl(fallbackOrigin?: string): string {
  return `${getIssuer(fallbackOrigin)}/.well-known/oauth-protected-resource`;
}

export function getAllowedRedirectHosts(): string[] {
  const raw = process.env.OAUTH_ALLOWED_REDIRECT_HOSTS;
  if (!raw) return DEFAULT_ALLOWED_REDIRECT_HOSTS;
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function getAuthorizationServerMetadata(fallbackOrigin?: string) {
  const issuer = getIssuer(fallbackOrigin);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    scopes_supported: Object.keys(OAUTH_SCOPES),
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}

export function getProtectedResourceMetadata(fallbackOrigin?: string) {
  const issuer = getIssuer(fallbackOrigin);
  return {
    resource: getResourceUrl(fallbackOrigin),
    authorization_servers: [issuer],
    scopes_supported: Object.keys(OAUTH_SCOPES),
    bearer_methods_supported: ["header"],
    resource_name: "Bentop Collection ERP",
  };
}
