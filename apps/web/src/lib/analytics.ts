// Browser-side analytics: the GA4 ecommerce dataLayer with Consent Mode v2.
// Consent defaults to denied in an inline script in <head> (see layout.tsx)
// before any tag loads; GTM, when NEXT_PUBLIC_GTM_ID is set, fans the
// dataLayer out to GA4, Meta and TikTok. The same events go to
// /api/events (first-party, into product_event) only after consent.
import type { BasketLine, Product, Variant } from "./types";
import { pounds } from "./money";

type DLObject = Record<string, unknown>;
declare global {
  interface Window {
    dataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export type ConsentChoice = "granted" | "denied";
export const CONSENT_KEY = "kx-consent";

function dl(): unknown[] {
  window.dataLayer = window.dataLayer || [];
  return window.dataLayer;
}

export function gtag(...args: unknown[]) {
  // gtag pushes the arguments object, which is what Consent Mode expects.
  // eslint-disable-next-line prefer-rest-params
  dl().push(arguments);
  void args;
}

export function consent(): ConsentChoice | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "granted" || v === "denied" ? v : null;
  } catch {
    return null;
  }
}

export function setConsent(choice: ConsentChoice) {
  try {
    localStorage.setItem(CONSENT_KEY, choice);
  } catch {}
  const v = choice;
  gtag("consent", "update", { ad_storage: v, ad_user_data: v, ad_personalization: v, analytics_storage: v });
  archLog({
    name: `consent.${choice}`,
    detail: "Consent Mode v2 update: ad_storage, ad_user_data, ad_personalization, analytics_storage",
    dests: [{ name: "GA4", blocked: choice === "denied" }, { name: "Meta", blocked: choice === "denied" }, { name: "TikTok", blocked: choice === "denied" }],
  });
}

// ---------- Architect view event bus ----------
export type ArchEvent = { name: string; detail?: string; dests?: { name: string; server?: boolean; blocked?: boolean }[]; data?: unknown; at?: string };
const history: ArchEvent[] = [];
export function archLog(e: ArchEvent) {
  const ev = { ...e, at: new Date().toLocaleTimeString("en-GB") };
  history.unshift(ev);
  if (history.length > 60) history.pop();
  window.dispatchEvent(new CustomEvent("kx:log", { detail: ev }));
}
export function archHistory(): ArchEvent[] {
  return history.slice();
}

// ---------- Session id (first-party, for product_event) ----------
export function sessionId(): string {
  try {
    let id = sessionStorage.getItem("kx-sid");
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem("kx-sid", id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

// ---------- GA4 ecommerce ----------
export type GAItem = DLObject & { item_id: string; item_name: string; price: number; quantity: number };

export function itemFromProduct(p: Product, v?: Variant | null, qty = 1, extra: DLObject = {}): GAItem {
  return {
    item_id: v?.sku ?? p.variants[0]?.sku ?? String(p.id),
    item_name: p.name,
    item_brand: p.brand,
    item_category: p.categoryName,
    item_variant: v ? `${v.colour} / ${v.size}` : undefined,
    item_group_id: `KX${String(p.id).padStart(4, "0")}`,
    price: pounds(p.price),
    quantity: qty,
    ...extra,
  };
}

export function itemFromLine(l: BasketLine, qty = l.qty): GAItem {
  return {
    item_id: l.sku,
    item_name: l.name,
    item_brand: l.brand,
    item_category: l.category,
    item_variant: `${l.colour} / ${l.size}`,
    item_group_id: `KX${String(l.productId).padStart(4, "0")}`,
    price: pounds(l.price),
    quantity: qty,
  };
}

// product_event only accepts these (see 0009_analytics.sql).
const SERVER_EVENTS = new Set(["view_item_list", "select_item", "view_item", "add_to_cart", "remove_from_cart", "begin_checkout"]);

export function track(event: string, ecommerce: DLObject, summary?: string) {
  const granted = consent() === "granted";
  // Clear the previous ecommerce object, as Google recommends.
  dl().push({ ecommerce: null });
  const obj = { event, ecommerce };
  dl().push(obj);
  archLog({
    name: event,
    detail: (summary ? summary + " · " : "") + "dataLayer.push",
    data: obj,
    dests: [
      { name: "GA4", blocked: !granted },
      { name: "Meta", blocked: !granted },
      { name: "TikTok", blocked: !granted },
      { name: "product_event", server: true, blocked: !granted || !SERVER_EVENTS.has(event) },
    ],
  });
  if (granted && SERVER_EVENTS.has(event)) {
    const items = ((ecommerce.items as GAItem[] | undefined) ?? []).slice(0, 20);
    const body = JSON.stringify({
      event,
      sessionId: sessionId(),
      listName: ecommerce.item_list_name ?? null,
      skus: items.map((i) => i.item_id),
      device: window.matchMedia("(max-width: 640px)").matches ? "mobile" : window.matchMedia("(max-width: 1024px)").matches ? "tablet" : "desktop",
      utmSource: new URLSearchParams(location.search).get("utm_source"),
    });
    if (!navigator.sendBeacon?.("/api/events", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/events", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
    }
  }
}
