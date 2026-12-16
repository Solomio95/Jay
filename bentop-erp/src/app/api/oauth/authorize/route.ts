import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { AUTH_CODE_TTL_SECONDS, getIssuer } from "@/lib/oauth/config";
import { hashToken, randomToken } from "@/lib/oauth/crypto";
import { paramsFromForm, validateAuthorizeRequest } from "@/lib/oauth/authorize";
import { buildRedirect } from "@/lib/oauth/redirect";

function page(message: string, status: number) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>AI app sign-in</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1 style="font-size:1.25rem">Could not connect the app</h1><p>${message}</p><p><a href="/">Back to the ERP</a></p></body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" } }
  );
}

function redirect(location: string) {
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

/** The approval form on /oauth/authorize posts here. */
export async function POST(request: Request) {
  const requestOrigin = new URL(request.url).origin;
  const issuer = getIssuer(requestOrigin);

  // Only our own consent page may submit this form.
  const origin = request.headers.get("origin");
  if (!origin || (origin !== new URL(issuer).origin && origin !== requestOrigin)) {
    return page("This request did not come from the ERP's own approval page.", 403);
  }

  const session = await auth();
  const sessionUserId = (session?.user as { id?: string } | undefined)?.id;
  if (!sessionUserId) return page("Your ERP session has ended. Start the connection again from the AI app.", 401);

  const form = await request.formData();
  const validation = await validateAuthorizeRequest(paramsFromForm(form), requestOrigin);
  if (validation.kind === "fatal") return page(validation.message, 400);
  if (validation.kind === "redirect") {
    return redirect(
      buildRedirect(validation.redirectUri, {
        error: validation.error,
        error_description: validation.description,
        state: validation.state,
        iss: issuer,
      })
    );
  }

  const req = validation.request;

  if (form.get("decision") !== "approve") {
    return redirect(
      buildRedirect(req.redirectUri, {
        error: "access_denied",
        error_description: "The user declined",
        state: req.state,
        iss: issuer,
      })
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: sessionUserId },
    select: { id: true, isActive: true, aiAccess: true },
  });
  if (!user?.isActive || !user.aiAccess) {
    return page("AI access is not switched on for your account. Ask an admin to turn it on in Settings → AI Access.", 403);
  }

  const code = randomToken();
  await prisma.oAuthAuthorizationCode.create({
    data: {
      codeHash: hashToken(code),
      clientId: req.client.id,
      userId: user.id,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      scope: req.scope,
      resource: req.resource,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000),
    },
  });

  return redirect(buildRedirect(req.redirectUri, { code, state: req.state, iss: issuer }));
}
