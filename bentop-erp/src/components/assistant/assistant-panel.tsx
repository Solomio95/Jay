"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Loader2, RotateCcw, Send, Sparkles, X, Check, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Step = { tool: string; arguments: unknown; ok: boolean };
type Turn = { role: "user" | "assistant"; content: string; steps?: Step[]; error?: boolean };

const STORAGE_KEY = "bentop-assistant-conversation";

const STARTERS = [
  "What's low or out of stock right now?",
  "How did sales do in the last 7 days?",
  "Show stock for a parent SKU, e.g. 10122MNS",
  "Which consignment partners have unpaid invoices?",
];

const TOOL_LABELS: Record<string, string> = {
  search_stock: "Checked stock",
  low_stock: "Checked low stock",
  sales_summary: "Looked at sales",
  find_orders: "Searched orders",
  get_order: "Opened an order",
  consignment_balances: "Checked consignment balances",
  list_locations: "Listed locations",
};

function stepLabel(step: Step) {
  const base = TOOL_LABELS[step.tool] ?? step.tool;
  const args = (step.arguments ?? {}) as Record<string, unknown>;
  const detail = args.query ?? args.order_number ?? args.location ?? args.partner;
  return typeof detail === "string" ? `${base}: ${detail}` : base;
}

function loadConversation(): Turn[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Turn[]) : [];
  } catch {
    return [];
  }
}

export function AssistantPanel({ userName }: { userName: string }) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setTurns(loadConversation()), []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-40)));
    } catch {
      // Storage may be unavailable (private mode); the conversation just won't survive a reload.
    }
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [turns]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    const next: Turn[] = [...turns, { role: "user", content: text }];
    setTurns(next);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/v1/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: next.filter((t) => !t.error).map((t) => ({ role: t.role, content: t.content })),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error?.message ?? "Something went wrong. Please try again.");
      setTurns([...next, { role: "assistant", content: body.data.reply, steps: body.data.steps }]);
    } catch (e) {
      setTurns([...next, { role: "assistant", content: e instanceof Error ? e.message : "Something went wrong.", error: true }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const firstName = userName.split(" ")[0];

  return (
    <>
      {!open && (
        <Button
          onClick={() => setOpen(true)}
          className="fixed z-40 right-4 bottom-20 md:bottom-6 rounded-full shadow-lg h-12 px-4 gap-2"
          aria-label="Ask the AI assistant"
        >
          <Sparkles className="h-4 w-4" />
          Ask AI
        </Button>
      )}

      {open && (
        <div
          className="fixed z-50 inset-0 md:inset-auto md:right-4 md:bottom-4 md:top-20 md:w-[420px] flex flex-col bg-background md:rounded-xl md:border shadow-2xl"
          role="dialog"
          aria-label="AI assistant"
        >
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <Bot className="h-5 w-5 text-blue-500" />
            <div className="flex-1">
              <div className="font-semibold text-sm">ERP Assistant</div>
              <div className="text-xs text-muted-foreground">Read only · uses the data you can see</div>
            </div>
            {turns.length > 0 && (
              <Button variant="ghost" size="icon" onClick={() => setTurns([])} aria-label="New conversation" disabled={busy}>
                <RotateCcw className="h-4 w-4" />
              </Button>
            )}
            <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close assistant">
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {turns.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm">
                  Hi {firstName}! Ask me about stock, sales, orders or consignment. I can look things up but can&apos;t change anything.
                </p>
                <div className="grid gap-2">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      onClick={() => ask(s)}
                      className="text-left text-sm rounded-lg border px-3 py-2 hover:bg-muted transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((t, i) =>
              t.role === "user" ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary text-primary-foreground px-3 py-2 text-sm whitespace-pre-wrap">
                    {t.content}
                  </div>
                </div>
              ) : (
                <div key={i} className="space-y-1.5">
                  {t.steps && t.steps.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {t.steps.map((s, j) => (
                        <span
                          key={j}
                          className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {s.ok ? <Check className="h-3 w-3" /> : <CircleAlert className="h-3 w-3" />}
                          {stepLabel(s)}
                        </span>
                      ))}
                    </div>
                  )}
                  <div
                    className={`max-w-[95%] rounded-2xl rounded-bl-sm px-3 py-2 text-sm whitespace-pre-wrap ${
                      t.error ? "bg-destructive/10 text-destructive" : "bg-muted"
                    }`}
                  >
                    {t.content}
                  </div>
                </div>
              )
            )}

            {busy && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Looking that up…
              </div>
            )}
          </div>

          <form
            className="border-t p-3 flex gap-2 items-end"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  ask(input);
                }
              }}
              placeholder="Ask about stock, sales, orders…"
              rows={1}
              maxLength={4000}
              className="min-h-10 max-h-32 resize-none text-base md:text-sm"
              disabled={busy}
            />
            <Button type="submit" size="icon" disabled={busy || !input.trim()} aria-label="Send">
              <Send className="h-4 w-4" />
            </Button>
          </form>
          <p className="px-3 pb-2 text-[11px] text-muted-foreground">
            Answers come from an AI (OpenAI) and may be wrong. Check important figures in the ERP.
          </p>
        </div>
      )}
    </>
  );
}
