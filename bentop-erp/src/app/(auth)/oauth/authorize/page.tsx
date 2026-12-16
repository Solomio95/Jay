import { ShieldCheck, ShieldAlert, Bot } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { OAUTH_SCOPES, getIssuer, type OAuthScope } from "@/lib/oauth/config";
import { paramsFromSearch, validateAuthorizeRequest } from "@/lib/oauth/authorize";
import { buildRedirect } from "@/lib/oauth/redirect";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

function Shell({ icon, title, description, children }: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 to-slate-800 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-slate-900 text-blue-400">
            {icon}
          </div>
          <CardTitle className="text-xl">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
    </div>
  );
}

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = await searchParams;
  const params = paramsFromSearch(search);
  const validation = await validateAuthorizeRequest(params);

  if (validation.kind === "fatal") {
    return (
      <Shell icon={<ShieldAlert className="h-8 w-8" />} title="Can't connect this app">
        <p className="text-sm text-muted-foreground">{validation.message}</p>
        <p className="text-sm text-muted-foreground">Try removing and adding the ERP again in the AI app.</p>
      </Shell>
    );
  }

  if (validation.kind === "redirect") {
    redirect(
      buildRedirect(validation.redirectUri, {
        error: validation.error,
        error_description: validation.description,
        state: validation.state,
        iss: getIssuer(),
      })
    );
  }

  const req = validation.request;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  const user = userId
    ? await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, isActive: true, aiAccess: true } })
    : null;

  if (!user?.isActive || !user.aiAccess) {
    return (
      <Shell
        icon={<ShieldAlert className="h-8 w-8" />}
        title="AI access is off for your account"
        description={user ? `Signed in as ${user.email}` : undefined}
      >
        <p className="text-sm text-muted-foreground">
          An admin has to switch on AI access for you before {req.client.clientName} can use the ERP.
          Ask an admin to turn it on in <span className="font-medium">Settings → AI Access</span>, then try again.
        </p>
      </Shell>
    );
  }

  const returnHost = new URL(req.redirectUri).host;
  const scopes = req.scope.split(" ") as OAuthScope[];

  return (
    <Shell
      icon={<Bot className="h-8 w-8" />}
      title={`Connect ${req.client.clientName}?`}
      description={`Signed in as ${user.name} (${user.email})`}
    >
      <div className="rounded-md border p-3 text-sm space-y-2">
        <p className="font-medium">This app will be able to:</p>
        <ul className="space-y-1">
          {scopes.map((s) => (
            <li key={s} className="flex gap-2">
              <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0 text-green-600" />
              <span>{OAUTH_SCOPES[s]}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          It sees only what your own account can see. Everything it does is recorded in the audit log.
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        After you choose, you&apos;ll go back to <span className="font-mono font-medium text-foreground">{returnHost}</span>.
        Only approve if you started this from that app. You or an admin can disconnect it at any time.
      </p>
      <form method="post" action="/api/oauth/authorize" className="flex gap-2">
        <input type="hidden" name="response_type" value="code" />
        <input type="hidden" name="client_id" value={req.client.clientId} />
        <input type="hidden" name="redirect_uri" value={req.redirectUri} />
        <input type="hidden" name="code_challenge" value={req.codeChallenge} />
        <input type="hidden" name="code_challenge_method" value="S256" />
        <input type="hidden" name="scope" value={req.scope} />
        <input type="hidden" name="resource" value={req.resource} />
        {req.state !== undefined && <input type="hidden" name="state" value={req.state} />}
        <Button type="submit" name="decision" value="deny" variant="outline" className="flex-1">
          Cancel
        </Button>
        <Button type="submit" name="decision" value="approve" className="flex-1">
          Allow
        </Button>
      </form>
    </Shell>
  );
}
