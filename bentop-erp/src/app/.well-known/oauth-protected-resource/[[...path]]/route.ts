import { getProtectedResourceMetadata } from "@/lib/oauth/config";
import { corsPreflight, oauthJson } from "@/lib/oauth/http";

// RFC 9728. Served at the root and at the resource-path variant
// (/.well-known/oauth-protected-resource/api/mcp) that some clients try first.
export async function GET(request: Request) {
  return oauthJson(getProtectedResourceMetadata(new URL(request.url).origin));
}

export const OPTIONS = corsPreflight;
