"use client";

import { useState } from "react";
import { Bot, Unplug } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AiAccessUserRow } from "@/lib/oauth/admin";

function formatWhen(iso: string | null) {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });
}

export function AiAccessClient({ initialUsers }: { initialUsers: AiAccessUserRow[] }) {
  const [users, setUsers] = useState(initialUsers);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/v1/ai-access");
    if (res.ok) setUsers((await res.json()).data);
  }

  async function toggle(user: AiAccessUserRow, aiAccess: boolean) {
    if (!aiAccess && user.connections.length > 0) {
      const ok = window.confirm(
        `Switch off AI access for ${user.name}? Their ${user.connections.length} connected app(s) will be signed out.`
      );
      if (!ok) return;
    }
    setBusy(user.id);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai-access/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiAccess }),
      });
      if (!res.ok) throw new Error((await res.json()).error?.message ?? "Could not update");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(user: AiAccessUserRow, grantId: string, app: string) {
    if (!window.confirm(`Disconnect ${app} for ${user.name}? It will be signed out immediately.`)) return;
    setBusy(grantId);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai-access/grants/${grantId}/revoke`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).error?.message ?? "Could not disconnect");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disconnect");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {users.filter((u) => u.aiAccess && u.isActive).length} of {users.filter((u) => u.isActive).length} active people
        have AI access
      </p>
      {error && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-4 py-2 text-sm text-destructive">{error}</div>
      )}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">AI access</TableHead>
              <TableHead>Person</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Connected apps</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id} className={u.isActive ? undefined : "opacity-50"}>
                <TableCell>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox
                      checked={u.aiAccess}
                      disabled={busy === u.id || !u.isActive}
                      onCheckedChange={(v) => toggle(u, v === true)}
                      aria-label={`AI access for ${u.name}`}
                    />
                    {u.aiAccess ? "On" : "Off"}
                  </label>
                </TableCell>
                <TableCell>
                  <div className="font-medium">{u.name}</div>
                  <div className="text-xs text-muted-foreground">{u.email}</div>
                  {!u.isActive && <Badge variant="outline" className="mt-1">Inactive</Badge>}
                </TableCell>
                <TableCell>
                  <Badge variant="secondary">{u.role}</Badge>
                </TableCell>
                <TableCell>
                  {u.connections.length === 0 ? (
                    <span className="text-sm text-muted-foreground">None</span>
                  ) : (
                    <ul className="space-y-2">
                      {u.connections.map((c) => (
                        <li key={c.id} className="flex items-center gap-3 text-sm">
                          <Bot className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <div className="font-medium">
                              {c.app} <Badge variant="outline" className="ml-1">{c.scope === "erp.read" ? "Read only" : c.scope}</Badge>
                            </div>
                            <div className="text-xs text-muted-foreground">
                              Connected {formatWhen(c.createdAt)} · Last used {formatWhen(c.lastUsedAt)}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === c.id}
                            onClick={() => disconnect(u, c.id, c.app)}
                          >
                            <Unplug className="h-4 w-4 mr-1" /> Disconnect
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
