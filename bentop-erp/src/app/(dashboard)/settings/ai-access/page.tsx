import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AiAccessClient } from "@/components/settings/ai-access-client";
import { loadAiAccessOverview } from "@/lib/oauth/admin";
import { getResourceUrl } from "@/lib/oauth/config";
import { assistantConfig } from "@/lib/assistant/openai";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

export default async function AiAccessPage() {
  const session = await auth();
  const role = (session?.user as unknown as { role: string } | undefined)?.role ?? "VIEWER";
  if (role !== "ADMIN") redirect("/settings");

  const users = await loadAiAccessOverview();
  const assistant = assistantConfig();
  let connectorUrl: string | null = null;
  try {
    connectorUrl = getResourceUrl();
  } catch {
    connectorUrl = null;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">AI Access</h2>
        <p className="text-muted-foreground">
          Choose who may use AI with the ERP: the built-in &quot;Ask AI&quot; assistant and ChatGPT. Off for everyone until you switch it on. Admin only.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">How it works</CardTitle>
        </CardHeader>
        <CardContent className="text-sm space-y-2 text-muted-foreground">
          <p>Switching on AI access lets a person use two things:</p>
          <p className="font-medium text-foreground">The &quot;Ask AI&quot; assistant inside the ERP</p>
          <div className="flex flex-wrap items-center gap-2">
            {assistant.configured ? (
              <Badge variant="secondary">Ready · model {assistant.model}</Badge>
            ) : (
              <>
                <Badge variant="outline">Not set up</Badge>
                <span>Add OPENAI_API_KEY to the server&apos;s .env and restart. See SETUP.md §13.</span>
              </>
            )}
          </div>
          <p className="font-medium text-foreground pt-2">ChatGPT</p>
          <ol className="list-decimal pl-5 space-y-1">
            <li>Switch on AI access for a person below.</li>
            <li>
              In ChatGPT they add the ERP as a connector using{" "}
              <span className="font-mono text-foreground break-all">{connectorUrl ?? "(set AUTH_URL first)"}</span>
            </li>
            <li>ChatGPT sends them to the ERP to sign in and press Allow.</li>
          </ol>
          <p>
            Connected apps are <span className="font-medium text-foreground">read only</span>{" "}and see only what that
            person&apos;s role can see. Switching access off, or pressing Disconnect, signs the app out at once.
            Every change here is written to the audit log.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">People</CardTitle>
        </CardHeader>
        <CardContent>
          <AiAccessClient initialUsers={users} />
        </CardContent>
      </Card>
    </div>
  );
}
