"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StockCountStatus } from "./stock-count-status";

type Line = {
  id: string;
  sku: string;
  parentSku: string;
  productName: string;
  color: string | null;
  size: string | null;
  countedQuantity: number;
  systemQuantity: number;
  difference: number;
  differenceValueMyr: number;
  appliedDelta: number | null;
  consignmentRemaining: number | null;
  consignmentDifference: number | null;
};

type Detail = {
  id: string;
  countNumber: string;
  status: string;
  note: string | null;
  dueDate: string | null;
  requestedAt: string;
  requestedBy: string;
  submittedAt: string | null;
  submittedBy: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  location: { id: string; name: string; type: string };
  isConsignment: boolean;
  lines: Line[];
  summary: {
    items: number;
    itemsDifferent: number;
    unitsOver: number;
    unitsShort: number;
    netValueMyr: number;
    consignmentItemsDifferent: number | null;
  };
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const rm = (n: number) => `${n < 0 ? "-" : ""}RM ${Math.abs(n).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const tone = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-destructive" : "text-muted-foreground");

export function StockCountReviewClient({ id }: { id: string }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/stock-counts/${id}`, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error?.message ?? "Could not load this count");
      return;
    }
    setData(json.data);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const lines = useMemo(() => {
    if (!data) return [];
    if (showAll) return data.lines;
    return data.lines.filter((l) => l.difference !== 0 || (l.consignmentDifference ?? 0) !== 0);
  }, [data, showAll]);

  async function act(action: "approve" | "recount" | "cancel") {
    const confirmText = {
      approve: "Approve this count? Stock at this location will be corrected by the differences shown.",
      recount: "Send this count back to the promoter to count again? Their figures will be cleared.",
      cancel: "Cancel this count? Nothing in stock will change.",
    }[action];
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/stock-counts/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? "That didn't work");
      setMessage(
        action === "approve"
          ? `Approved. Stock corrected on ${json.data.adjustedItems} item(s).`
          : action === "recount"
            ? "Sent back for a recount."
            : "Count cancelled."
      );
      setNote("");
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "That didn't work");
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-destructive">{error}</p>;
  if (!data) return <p className="text-muted-foreground">Loading…</p>;

  const s = data.summary;
  const canDecide = data.status === "SUBMITTED";
  const canCancel = data.status === "REQUESTED" || data.status === "SUBMITTED";
  const showApplied = data.status === "APPROVED";

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href="/inventory/stock-counts" className="inline-flex items-center text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="h-4 w-4 mr-1" /> Stock Counts
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-bold tracking-tight font-mono">{data.countNumber}</h2>
          <StockCountStatus status={data.status} />
        </div>
        <p className="text-muted-foreground">
          {data.location.name} · requested by {data.requestedBy}, {when(data.requestedAt)}
          {data.dueDate ? ` · send by ${new Date(data.dueDate).toLocaleDateString("en-MY")}` : ""}
          {data.submittedBy ? ` · counted by ${data.submittedBy}, ${when(data.submittedAt)}` : ""}
          {data.reviewedBy ? ` · ${data.status.toLowerCase()} by ${data.reviewedBy}, ${when(data.reviewedAt)}` : ""}
        </p>
        {data.note && <p className="text-sm">Note to promoter: {data.note}</p>}
        {data.reviewNote && <p className="text-sm">Review note: {data.reviewNote}</p>}
      </div>

      {data.status === "REQUESTED" ? (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            Waiting for the promoter to send this count. Nothing to review yet.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <Stat label="Items counted" value={`${s.items}`} />
            <Stat label="Items different" value={`${s.itemsDifferent}`} />
            <Stat label="Units over / short" value={`+${s.unitsOver} / -${s.unitsShort}`} />
            <Stat label="Net value (selling price)" value={rm(s.netValueMyr)} className={tone(s.netValueMyr)} />
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
              <CardTitle className="text-base">{showAll ? "All items" : "Differences"}</CardTitle>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                Show all items
              </label>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.isConsignment && (
                <p className="text-xs text-muted-foreground">
                  “Consignment records” is shipped minus sold minus returned on open consignment shipments. It is shown for
                  comparison only; approving changes stock, not consignment shipments.
                </p>
              )}
              {lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">Every item matches. Tick “Show all items” to see them.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>SKU</TableHead>
                        <TableHead>Item</TableHead>
                        <TableHead className="text-right">ERP stock</TableHead>
                        <TableHead className="text-right">Counted</TableHead>
                        <TableHead className="text-right">Difference</TableHead>
                        <TableHead className="text-right">Value</TableHead>
                        {data.isConsignment && <TableHead className="text-right">Consignment records</TableHead>}
                        {showApplied && <TableHead className="text-right">Applied</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lines.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">{l.sku}</TableCell>
                          <TableCell>
                            {l.productName}
                            <span className="block text-xs text-muted-foreground">{[l.color, l.size].filter(Boolean).join(" · ")}</span>
                          </TableCell>
                          <TableCell className="text-right">{l.systemQuantity}</TableCell>
                          <TableCell className="text-right font-medium">{l.countedQuantity}</TableCell>
                          <TableCell className={`text-right font-medium ${tone(l.difference)}`}>{signed(l.difference)}</TableCell>
                          <TableCell className={`text-right ${tone(l.differenceValueMyr)}`}>{l.difference ? rm(l.differenceValueMyr) : "—"}</TableCell>
                          {data.isConsignment && (
                            <TableCell className="text-right">
                              {l.consignmentRemaining}
                              {l.consignmentDifference ? (
                                <span className={`block text-xs ${tone(l.consignmentDifference)}`}>counted {signed(l.consignmentDifference)}</span>
                              ) : null}
                            </TableCell>
                          )}
                          {showApplied && <TableCell className="text-right">{l.appliedDelta === null ? "—" : signed(l.appliedDelta)}</TableCell>}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {canCancel && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Decision</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {canDecide && (
              <p className="text-sm text-muted-foreground">
                Approving corrects stock at {data.location.name} by each difference. Sales made after the promoter sent the count are
                kept: the correction is the difference, not an overwrite.
              </p>
            )}
            <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional, saved with the decision)" />
            <div className="flex flex-wrap gap-2">
              {canDecide && (
                <Button onClick={() => act("approve")} disabled={busy}>
                  <Check className="h-4 w-4 mr-2" /> Approve and correct stock
                </Button>
              )}
              {canDecide && (
                <Button variant="outline" onClick={() => act("recount")} disabled={busy}>
                  <RotateCcw className="h-4 w-4 mr-2" /> Ask to recount
                </Button>
              )}
              <Button variant="ghost" onClick={() => act("cancel")} disabled={busy}>
                <X className="h-4 w-4 mr-2" /> Cancel count
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {message && <p className="text-sm">{message}</p>}
    </div>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`text-xl font-semibold ${className}`}>{value}</p>
      </CardContent>
    </Card>
  );
}
