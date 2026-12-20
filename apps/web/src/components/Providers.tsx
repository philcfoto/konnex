"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { archLog, itemFromLine, track, type GAItem } from "@/lib/analytics";
import { pounds } from "@/lib/money";
import type { BasketLine } from "@/lib/types";

type BasketCtx = {
  lines: BasketLine[];
  ready: boolean;
  count: number;
  add: (sku: string, qty: number, item: GAItem) => Promise<boolean>;
  setQty: (line: BasketLine, qty: number) => Promise<void>;
  refresh: () => Promise<void>;
  clear: () => void;
  toast: (msg: string) => void;
};

const Ctx = createContext<BasketCtx | null>(null);

export function useBasket(): BasketCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useBasket outside Providers");
  return c;
}

async function post(sku: string, qty: number, mode: "add" | "set") {
  const res = await fetch("/api/basket", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sku, qty, mode }),
  });
  const data = (await res.json()) as { lines?: BasketLine[]; error?: string };
  return { ok: res.ok, ...data };
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [lines, setLines] = useState<BasketLine[]>([]);
  const [ready, setReady] = useState(false);
  const [msg, setMsg] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const toast = useCallback((m: string) => {
    setMsg(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(""), 2600);
  }, []);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/basket", { cache: "no-store" });
    if (res.ok) setLines(((await res.json()) as { lines: BasketLine[] }).lines);
    setReady(true);
  }, []);

  useEffect(() => {
    // Load the basket once on mount; it lives in PostgreSQL, not React.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    // Keep campaign tags for the order (orders.utm_*), first touch per session.
    const sp = new URLSearchParams(location.search);
    for (const k of ["source", "medium", "campaign"]) {
      const v = sp.get(`utm_${k}`);
      if (v && !sessionStorage.getItem(`kx-utm-${k}`)) sessionStorage.setItem(`kx-utm-${k}`, v.slice(0, 60));
    }
  }, [refresh]);

  const add = useCallback(
    async (sku: string, qty: number, item: GAItem) => {
      const r = await post(sku, qty, "add");
      if (r.lines) setLines(r.lines);
      archLog({ name: "POST /api/basket", detail: `Basket line ${sku} written to PostgreSQL (basket_line); basket id in an httpOnly cookie`, dests: [{ name: "PostgreSQL", server: true }] });
      if (!r.ok) {
        toast(r.error ?? "Couldn't add that. Try again.");
        return false;
      }
      track("add_to_cart", { currency: "GBP", value: pounds(item.price * 100 * qty), items: [{ ...item, quantity: qty }] }, sku);
      return true;
    },
    [toast],
  );

  const setQty = useCallback(
    async (line: BasketLine, qty: number) => {
      const r = await post(line.sku, qty, "set");
      if (r.lines) setLines(r.lines);
      if (!r.ok) {
        toast(r.error ?? "Couldn't update the basket.");
        return;
      }
      const diff = qty - line.qty;
      if (diff < 0) track("remove_from_cart", { currency: "GBP", value: pounds(line.price * -diff), items: [itemFromLine(line, -diff)] }, line.sku);
      if (diff > 0) track("add_to_cart", { currency: "GBP", value: pounds(line.price * diff), items: [itemFromLine(line, diff)] }, line.sku);
    },
    [toast],
  );

  const clear = useCallback(() => setLines([]), []);
  const value = useMemo(
    () => ({ lines, ready, count: lines.reduce((n, l) => n + l.qty, 0), add, setQty, refresh, clear, toast }),
    [lines, ready, add, setQty, refresh, clear, toast],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className={"toast" + (msg ? " show" : "")} role="status" aria-live="polite">
        {msg}
      </div>
    </Ctx.Provider>
  );
}

export function BasketCount() {
  const { count } = useBasket();
  return (
    <span className="count" data-zero={count === 0 ? "" : undefined}>
      {count || ""}
      <span className="sr-only"> items</span>
    </span>
  );
}
