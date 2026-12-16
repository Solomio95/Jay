import { getAuthorizationServerMetadata } from "@/lib/oauth/config";
import { corsPreflight, oauthJson } from "@/lib/oauth/http";

// RFC 8414 authorization server metadata.
export async function GET(request: Request) {
  return oauthJson(getAuthorizationServerMetadata(new URL(request.url).origin));
}

export const OPTIONS = corsPreflight;
