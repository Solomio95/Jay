"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StockCountStatus } from "./stock-count-status";

type Location = { id: string; name: string; type: string; promoters: number };
type CountRow = {
  id: string;
  countNumber: string;
  status: string;
  dueDate: string | null;
  requestedAt: string;
  submittedAt: string | null;
  location: string;
  submittedBy: string | null;
  items: number;
};

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }) : "—";

export function StockCountsClient({ locations, counts }: { locations: Location[]; counts: CountRow[] }) {
  const router = useRouter();
  const counters = useMemo(() => locations.filter((l) => l.promoters > 0), [locations]);
  const [selected, setSelected] = useState<string[]>(counters.map((l) => l.id));
  const [showAll, setShowAll] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  const shownLocations = showAll ? locations : counters;
  const openLocations = new Set(
    counts.filter((c) => c.status === "REQUESTED" || c.status === "SUBMITTED").map((c) => c.location)
  );

  function toggle(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  async function requestCounts() {
    if (selected.length === 0) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/stock-counts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationIds: selected, dueDate: dueDate || undefined, note: note || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "Could not request counts");
      const { created, skipped } = json.data as { created: unknown[]; skipped: { location: string; reason: string }[] };
      setMessage({
        text:
          `Requested ${created.length} count(s).` +
          (skipped.length ? ` Skipped: ${skipped.map((s) => `${s.location} (${s.reason})`).join(", ")}.` : ""),
        tone: "ok",
      });
      setNote("");
      router.refresh();
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "Could not request counts", tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Request a count</CardTitle>
          <CardDescription>
            Each counter gets a full count of every item the ERP has a stock record for there. Promoters see it under Count on
            their phone.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <Label>Locations</Label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              Show locations without promoters
            </label>
          </div>
          {shownLocations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No location has a promoter yet. Give each promoter a home location in Settings → Users.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {shownLocations.map((l) => (
                <label key={l.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={selected.includes(l.id)} onChange={() => toggle(l.id)} />
                  <span className="flex-1">
                    {l.name}
                    <span className="block text-xs text-muted-foreground">
                      {l.promoters} promoter{l.promoters === 1 ? "" : "s"}
                      {openLocations.has(l.name) ? " · count already open" : ""}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="due">Send by (optional)</Label>
              <Input id="due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="note">Note to promoters (optional)</Label>
              <Input id="note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Mid-month count" />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={requestCounts} disabled={busy || selected.length === 0}>
              <ClipboardList className="h-4 w-4 mr-2" />
              Request count{selected.length === 1 ? "" : "s"} ({selected.length})
            </Button>
            {message && (
              <span className={`text-sm ${message.tone === "error" ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</span>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Counts</CardTitle>
        </CardHeader>
        <CardContent>
          {counts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No counts yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Count</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Requested</TableHead>
                    <TableHead>Send by</TableHead>
                    <TableHead>Counted by</TableHead>
                    <TableHead className="text-right">Items</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {counts.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <Link href={`/inventory/stock-counts/${c.id}`} className="font-mono text-sm underline-offset-2 hover:underline">
                          {c.countNumber}
                        </Link>
                      </TableCell>
                      <TableCell>{c.location}</TableCell>
                      <TableCell>
                        <StockCountStatus status={c.status} />
                      </TableCell>
                      <TableCell>{fmt(c.requestedAt)}</TableCell>
                      <TableCell>{fmt(c.dueDate)}</TableCell>
                      <TableCell>{c.submittedBy ? `${c.submittedBy}, ${fmt(c.submittedAt)}` : "—"}</TableCell>
                      <TableCell className="text-right">{c.items || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
