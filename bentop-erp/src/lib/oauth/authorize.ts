import { prisma } from "@/lib/db";
import { getIssuer, getResourceUrl, OAUTH_SCOPES, DEFAULT_SCOPE } from "./config";
import { isValidCodeChallenge } from "./crypto";

export type AuthorizeParams = {
  response_type?: string | null;
  client_id?: string | null;
  redirect_uri?: string | null;
  code_challenge?: string | null;
  code_challenge_method?: string | null;
  scope?: string | null;
  state?: string | null;
  resource?: string | null;
};

export type ValidAuthorizeRequest = {
  client: { id: string; clientId: string; clientName: string };
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  state?: string;
  resource: string;
};

/**
 * - `fatal`: we can't trust the redirect target, so show the error on our own page.
 * - `redirect`: the redirect target is registered, so the error goes back to the app.
 */
export type AuthorizeValidation =
  | { kind: "ok"; request: ValidAuthorizeRequest }
  | { kind: "fatal"; message: string }
  | { kind: "redirect"; redirectUri: string; error: string; description: string; state?: string };

function first(value: string | string[] | undefined | null): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function paramsFromSearch(search: Record<string, string | string[] | undefined>): AuthorizeParams {
  return {
    response_type: first(search.response_type),
    client_id: first(search.client_id),
    redirect_uri: first(search.redirect_uri),
    code_challenge: first(search.code_challenge),
    code_challenge_method: first(search.code_challenge_method),
    scope: first(search.scope),
    state: first(search.state),
    resource: first(search.resource),
  };
}

export function paramsFromForm(form: FormData): AuthorizeParams {
  const get = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" && v.length > 0 ? v : null;
  };
  return {
    response_type: get("response_type"),
    client_id: get("client_id"),
    redirect_uri: get("redirect_uri"),
    code_challenge: get("code_challenge"),
    code_challenge_method: get("code_challenge_method"),
    scope: get("scope"),
    state: get("state"),
    resource: get("resource"),
  };
}

/** Accepts only known scopes; an empty request gets the read-only default. */
export function normalizeScope(raw: string | null | undefined): string | null {
  const requested = (raw ?? "").split(/\s+/).filter(Boolean);
  if (requested.length === 0) return DEFAULT_SCOPE;
  const unique = [...new Set(requested)];
  if (unique.some((s) => !(s in OAUTH_SCOPES))) return null;
  return unique.join(" ");
}

/** Resource URLs are compared without a trailing slash. */
export function sameResource(a: string, b: string): boolean {
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}

export async function validateAuthorizeRequest(
  params: AuthorizeParams,
  fallbackOrigin?: string
): Promise<AuthorizeValidation> {
  if (!params.client_id) return { kind: "fatal", message: "The app did not say who it is (missing client_id)." };

  const client = await prisma.oAuthClient.findUnique({
    where: { clientId: params.client_id },
    select: { id: true, clientId: true, clientName: true, redirectUris: true },
  });
  if (!client) return { kind: "fatal", message: "This app is not registered with the ERP." };

  if (!params.redirect_uri || !client.redirectUris.includes(params.redirect_uri)) {
    return { kind: "fatal", message: "The app asked to return to an address it did not register." };
  }

  const redirectUri = params.redirect_uri;
  const state = params.state ?? undefined;
  const fail = (error: string, description: string): AuthorizeValidation => ({
    kind: "redirect",
    redirectUri,
    error,
    description,
    state,
  });

  if (params.response_type !== "code") {
    return fail("unsupported_response_type", "Only response_type=code is supported");
  }
  if (!params.code_challenge || !isValidCodeChallenge(params.code_challenge)) {
    return fail("invalid_request", "A valid PKCE code_challenge is required");
  }
  if (params.code_challenge_method !== "S256") {
    return fail("invalid_request", "code_challenge_method must be S256");
  }

  const scope = normalizeScope(params.scope);
  if (!scope) return fail("invalid_scope", "Unknown scope requested");

  const expectedResource = getResourceUrl(fallbackOrigin);
  if (params.resource && !sameResource(params.resource, expectedResource)) {
    return fail("invalid_target", `Unknown resource. Use ${expectedResource}`);
  }

  return {
    kind: "ok",
    request: {
      client: { id: client.id, clientId: client.clientId, clientName: client.clientName },
      redirectUri,
      codeChallenge: params.code_challenge,
      scope,
      state,
      resource: expectedResource,
    },
  };
}

export function issuerFor(fallbackOrigin?: string) {
  return getIssuer(fallbackOrigin);
}
