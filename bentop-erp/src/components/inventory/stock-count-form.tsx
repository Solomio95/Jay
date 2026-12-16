"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ClipboardList, Loader2, Plus, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { findScannedVariant } from "@/lib/barcode";

type Item = {
  productVariantId: string;
  sku: string;
  barcode: string | null;
  color: string;
  size: string;
  parentSku: string;
  productName: string;
};
type OpenCount = {
  id: string;
  countNumber: string;
  note: string | null;
  dueDate: string | null;
  location: { id: string; name: string };
  items: Item[];
};
type Recent = { countNumber: string; status: string; submittedAt: string | null; location: { name: string }; submittedBy: { name: string } | null };
type Draft = { values: Record<string, string>; extras: Item[] };

const draftKey = (countId: string) => `bentop-stock-count:${countId}`;

function readDraft(countId: string): Draft {
  try {
    const raw = localStorage.getItem(draftKey(countId));
    if (raw) return JSON.parse(raw) as Draft;
  } catch {
    // Storage unavailable: the count still works, it just won't survive a reload.
  }
  return { values: {}, extras: [] };
}

function formatDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }) : "";
}

/** Where the count screen talks to: promoters (their own counters) or office staff (any location). */
const ENDPOINTS = {
  promoter: {
    list: "/api/v1/promoter/stock-count",
    lookup: "/api/v1/promoter/stock-count/lookup",
    submit: (id: string) => `/api/v1/promoter/stock-count/${id}/submit`,
  },
  office: {
    list: "/api/v1/stock-counts/open",
    lookup: "/api/v1/stock-counts/lookup",
    submit: (id: string) => `/api/v1/stock-counts/${id}/submit`,
  },
} as const;

/** The blind count screen, phone-first. Promoters count their counter; office staff any location. */
export function StockCountForm({ mode }: { mode: "promoter" | "office" }) {
  const api = ENDPOINTS[mode];
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<OpenCount[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [extras, setExtras] = useState<Item[]>([]);
  const [search, setSearch] = useState("");
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [draftFor, setDraftFor] = useState<string | null>(null);

  // Only the first load shows the spinner; reloads after sending keep the page on screen.
  const load = useCallback(async () => {
    const res = await fetch(api.list);
    const json = await res.json().catch(() => null);
    const open: OpenCount[] = json?.data?.counts ?? [];
    setCounts(open);
    setRecent(json?.data?.recent ?? []);
    setActiveId((current) => (current && open.some((c) => c.id === current) ? current : (open[0]?.id ?? null)));
    setLoading(false);
  }, [api.list]);

  useEffect(() => {
    load();
  }, [load]);

  const active = counts.find((c) => c.id === activeId) ?? null;

  // Load this count's saved progress from the phone.
  useEffect(() => {
    if (!activeId) return;
    const draft = readDraft(activeId);
    setValues(draft.values);
    setExtras(draft.extras);
    setDraftFor(activeId);
  }, [activeId]);

  // Save progress on the phone as they go (only once this count's draft has been loaded).
  useEffect(() => {
    if (!activeId || draftFor !== activeId) return;
    try {
      localStorage.setItem(draftKey(activeId), JSON.stringify({ values, extras }));
    } catch {
      // ignore
    }
  }, [activeId, draftFor, values, extras]);

  const allItems = useMemo(() => (active ? [...active.items, ...extras] : []), [active, extras]);
  const countedCount = allItems.filter((i) => (values[i.productVariantId] ?? "") !== "").length;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((i) => {
      if (onlyUncounted && (values[i.productVariantId] ?? "") !== "") return false;
      if (!q) return true;
      return [i.sku, i.barcode ?? "", i.productName, i.parentSku, i.color].some((f) => f.toLowerCase().includes(q));
    });
  }, [allItems, search, onlyUncounted, values]);

  const groups = useMemo(() => {
    const map = new Map<string, { parentSku: string; productName: string; items: Item[] }>();
    for (const i of visible) {
      const g = map.get(i.parentSku) ?? { parentSku: i.parentSku, productName: i.productName, items: [] };
      g.items.push(i);
      map.set(i.parentSku, g);
    }
    return [...map.values()];
  }, [visible]);

  function setValue(variantId: string, raw: string) {
    const cleaned = raw.replace(/[^0-9]/g, "").slice(0, 6);
    setValues((v) => ({ ...v, [variantId]: cleaned }));
  }

  /** Enter in the scan box: an exact barcode/SKU match adds 1 to that item's count. */
  async function handleScan() {
    const code = search.trim();
    if (!code || !active) return;
    let match = findScannedVariant(allItems, code);
    if (!match) {
      const res = await fetch(`${api.lookup}?code=${encodeURIComponent(code)}`);
      const json = await res.json().catch(() => null);
      if (json?.data) {
        match = json.data as Item;
        setExtras((e) => [...e, match as Item]);
        setMessage({ text: `${match.sku} wasn't on your list, so it was added.`, tone: "ok" });
      } else {
        setMessage({ text: `No item found for "${code}".`, tone: "error" });
        return;
      }
    }
    const id = match.productVariantId;
    const next = String((Number(values[id] || 0) || 0) + 1);
    setValues((v) => ({ ...v, [id]: next }));
    setMessage((m) => (m?.text.includes("wasn't on your list") ? m : { text: `${match.sku}: ${next}`, tone: "ok" }));
    setSearch("");
  }

  async function submit() {
    if (!active) return;
    const missing = allItems.filter((i) => (values[i.productVariantId] ?? "") === "");
    if (missing.length > 0) {
      setOnlyUncounted(true);
      setSearch("");
      setMessage({ text: `${missing.length} item(s) still need a number. Enter 0 if there are none.`, tone: "error" });
      return;
    }
    if (!window.confirm(`Send your count of ${allItems.length} items to the office? You can't change it after sending.`)) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await fetch(api.submit(active.id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entries: allItems.map((i) => ({ productVariantId: i.productVariantId, countedQuantity: Number(values[i.productVariantId]) })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setMessage({ text: json?.error?.message ?? "Couldn't send. Check your connection and try again.", tone: "error" });
        if (json?.error?.code === "COUNT_INCOMPLETE") await load();
        return;
      }
      try {
        localStorage.removeItem(draftKey(active.id));
      } catch {
        // ignore
      }
      setDone(active.countNumber);
      await load();
    } catch {
      setMessage({ text: "Couldn't send. Your numbers are saved on this phone; try again when you have signal.", tone: "error" });
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  if (!active) {
    return (
      <div className="space-y-4 max-w-lg">
        <h2 className="text-2xl font-bold tracking-tight">Stock Count</h2>
        {done && (
          <div className="flex gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-200">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>Count {done} sent. Thank you! The office will check it.</span>
          </div>
        )}
        <div className="rounded-lg border p-4 text-sm text-muted-foreground">
          <ClipboardList className="h-6 w-6 mb-2" />
          {mode === "office"
            ? "No count is open. An admin can request one under Inventory → Stock Counts."
            : "No count is needed right now. When the office asks for one, it will show here."}
        </div>
        {recent.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Recent counts</h3>
            {recent.map((r) => (
              <div key={r.countNumber} className="flex justify-between rounded-md border px-3 py-2 text-sm">
                <span>
                  {r.location.name} · {formatDate(r.submittedAt)}
                </span>
                <span className="text-muted-foreground">{r.status === "APPROVED" ? "Approved" : "Waiting for office"}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-2xl pb-28 md:pb-0">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Stock Count</h2>
        <p className="text-sm text-muted-foreground">
          {active.location.name}
          {active.dueDate ? ` · please send by ${formatDate(active.dueDate)}` : ""}
        </p>
        {active.note && <p className="mt-1 text-sm rounded-md bg-muted px-3 py-2">{active.note}</p>}
      </div>

      {counts.length > 4 ? (
        <select
          aria-label="Location to count"
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm"
          value={active.id}
          onChange={(e) => setActiveId(e.target.value)}
        >
          {counts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.location.name} · {c.countNumber}
            </option>
          ))}
        </select>
      ) : counts.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {counts.map((c) => (
            <Button key={c.id} size="sm" variant={c.id === active.id ? "default" : "outline"} onClick={() => setActiveId(c.id)}>
              {c.location.name}
            </Button>
          ))}
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        Count every item on the shelf and in storage. Type the number, or scan each piece to add 1. Enter 0 for items you can&apos;t find.
      </p>

      <div className="sticky top-0 z-10 -mx-4 bg-background/95 px-4 py-2 backdrop-blur space-y-2 border-b">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <ScanLine className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleScan();
                }
              }}
              placeholder="Scan or search SKU / barcode"
              className="pl-9 h-11 text-base"
              enterKeyHint="done"
            />
          </div>
          <Button variant="outline" className="h-11" onClick={handleScan} aria-label="Add scanned item">
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span>
            <span className="font-semibold">{countedCount}</span> of {allItems.length} counted
          </span>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={onlyUncounted} onChange={(e) => setOnlyUncounted(e.target.checked)} className="h-4 w-4" />
            Not counted yet
          </label>
        </div>
        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
          <div
            className="h-full bg-primary transition-all"
            style={{ width: `${allItems.length ? (countedCount / allItems.length) * 100 : 0}%` }}
          />
        </div>
        {message && (
          <p className={`text-sm ${message.tone === "error" ? "text-destructive" : "text-green-700 dark:text-green-400"}`}>{message.text}</p>
        )}
      </div>

      {groups.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {onlyUncounted ? "Everything is counted. Press Send count below." : "Nothing matches your search."}
        </p>
      )}

      {groups.map((g) => (
        <div key={g.parentSku} className="rounded-lg border">
          <div className="border-b bg-muted/50 px-3 py-2">
            <div className="text-sm font-semibold">{g.parentSku}</div>
            <div className="text-xs text-muted-foreground">{g.productName}</div>
          </div>
          <div className="divide-y">
            {g.items.map((i) => (
              <label key={i.productVariantId} className="flex items-center gap-3 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="font-mono text-sm truncate">{i.sku}</div>
                  <div className="text-xs text-muted-foreground">
                    {i.color} · {i.size}
                  </div>
                </div>
                <Input
                  value={values[i.productVariantId] ?? ""}
                  onChange={(e) => setValue(i.productVariantId, e.target.value)}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="–"
                  aria-label={`Count for ${i.sku}`}
                  className="w-20 h-11 text-center text-lg font-semibold"
                />
              </label>
            ))}
          </div>
        </div>
      ))}

      <div className="fixed inset-x-0 bottom-16 z-20 border-t bg-background p-3 md:static md:border-0 md:p-0">
        <Button className="w-full h-12 text-base" onClick={submit} disabled={submitting}>
          {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
          Send count ({countedCount}/{allItems.length})
        </Button>
      </div>
    </div>
  );
}
