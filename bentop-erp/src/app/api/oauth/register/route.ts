import { prisma } from "@/lib/db";
import { getAllowedRedirectHosts } from "@/lib/oauth/config";
import { randomToken } from "@/lib/oauth/crypto";
import { checkRedirectUri } from "@/lib/oauth/redirect";
import { corsPreflight, oauthError, oauthJson } from "@/lib/oauth/http";

const MAX_REDIRECT_URIS = 10;

/**
 * RFC 7591 dynamic client registration. ChatGPT registers itself here the first time
 * someone adds the ERP as a connector. Registering grants nothing: a person with
 * AI access still has to sign in and approve.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "Body must be JSON");
  }

  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
    return oauthError("invalid_redirect_uri", `redirect_uris must list 1-${MAX_REDIRECT_URIS} URIs`);
  }

  const allowed = getAllowedRedirectHosts();
  const uris: string[] = [];
  for (const raw of redirectUris) {
    const check = checkRedirectUri(raw, allowed);
    if (!check.ok) return oauthError("invalid_redirect_uri", check.reason);
    uris.push(check.uri);
  }

  const authMethod = body.token_endpoint_auth_method;
  if (authMethod !== undefined && authMethod !== "none") {
    return oauthError("invalid_client_metadata", "Only public clients are supported (token_endpoint_auth_method=none)");
  }

  const grantTypes = Array.isArray(body.grant_types) ? body.grant_types : ["authorization_code", "refresh_token"];
  if (grantTypes.some((g) => g !== "authorization_code" && g !== "refresh_token")) {
    return oauthError("invalid_client_metadata", "Only authorization_code and refresh_token grants are supported");
  }

  const rawName = typeof body.client_name === "string" ? body.client_name.trim() : "";
  const clientName = (rawName || "AI app").slice(0, 100);

  const client = await prisma.oAuthClient.create({
    data: { clientId: `btc_${randomToken(18)}`, clientName, redirectUris: [...new Set(uris)] },
  });

  return oauthJson(
    {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    201
  );
}

export const OPTIONS = corsPreflight;
