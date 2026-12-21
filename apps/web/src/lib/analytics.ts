// Browser-side analytics: the GA4 ecommerce dataLayer with Consent Mode v2.
// Consent defaults to denied in an inline script in <head> (see layout.tsx
// and consentBootstrap below) before any tag loads. Google Tag Manager, when
// NEXT_PUBLIC_GTM_ID is set, fans the dataLayer out to GA4 (analytics
// consent) and Meta, TikTok and Klaviyo (marketing consent); see ADR 0012
// and gtm/konnex-container.json. The same events go to /api/events
// (first-party, into product_event) only after analytics consent.
import type { BasketLine, Product, ProductSummary, Variant } from "./types";
import { pounds } from "./money";
import { TAGS, VENDORS, type TagConfig } from "./tags";

type DLObject = Record<string, unknown>;
declare global {
  interface Window {
    dataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/** Two consent purposes: analytics (GA4, product_event) and marketing (ad pixels, Klaviyo onsite). */
export type Consent = { analytics: boolean; marketing: boolean };
export const CONSENT_KEY = "kx-consent";
export const ALL: Consent = { analytics: true, marketing: true };
export const NONE: Consent = { analytics: false, marketing: false };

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

/** Reads a stored choice. The first release stored "granted"/"denied"; those still count. */
export function parseConsent(raw: string | null): Consent | null {
  if (raw === "granted") return { ...ALL };
  if (raw === "denied") return { ...NONE };
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Consent>;
    if (typeof v?.analytics === "boolean" && typeof v?.marketing === "boolean") return { analytics: v.analytics, marketing: v.marketing };
  } catch {}
  return null;
}

export function consent(): Consent | null {
  try {
    return parseConsent(localStorage.getItem(CONSENT_KEY));
  } catch {
    return null;
  }
}

/** Consent Mode v2 signals for a choice. */
export function consentModeUpdate(c: Consent) {
  const a = c.analytics ? "granted" : "denied";
  const m = c.marketing ? "granted" : "denied";
  return { analytics_storage: a, ad_storage: m, ad_user_data: m, ad_personalization: m };
}

/** What a choice lets through, for the architect view. */
function destsFor(c: Consent | null) {
  return VENDORS.map((v) => ({
    name: TAGS[v.key] && TAGS.gtm_id ? v.name : `${v.name} (no ID)`,
    blocked: !c?.[v.needs] || !TAGS.gtm_id || !TAGS[v.key],
  }));
}

export function setConsent(choice: Consent) {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(choice));
  } catch {}
  gtag("consent", "update", consentModeUpdate(choice));
  // GTM triggers for the non-Google tags (Meta, TikTok, Klaviyo) listen for this.
  dl().push({ event: "kx_consent", consent: choice });
  archLog({
    name: `consent: analytics ${choice.analytics ? "on" : "off"}, marketing ${choice.marketing ? "on" : "off"}`,
    detail: "Consent Mode v2 update (analytics_storage, ad_storage, ad_user_data, ad_personalization) + kx_consent for GTM",
    dests: destsFor(choice),
  });
}

/**
 * Inline <head> script: tag IDs, Consent Mode defaults (all denied) and a
 * returning visitor's stored choice, all in the dataLayer before GTM loads.
 */
export function consentBootstrap(cfg: TagConfig = TAGS): string {
  return `
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent', 'default', {
  ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  analytics_storage: 'denied', functionality_storage: 'granted', security_storage: 'granted',
  wait_for_update: 500
});
gtag('set', 'ads_data_redaction', true);
gtag('set', 'url_passthrough', false);
dataLayer.push({ kx: ${JSON.stringify(cfg).replace(/</g, "\\u003c")} });
try {
  var r = localStorage.getItem('${CONSENT_KEY}'), c = null;
  if (r === 'granted') c = { analytics: true, marketing: true };
  else if (r === 'denied') c = { analytics: false, marketing: false };
  else if (r) { c = JSON.parse(r); if (typeof c.analytics !== 'boolean' || typeof c.marketing !== 'boolean') c = null; }
  if (c) {
    var a = c.analytics ? 'granted' : 'denied', m = c.marketing ? 'granted' : 'denied';
    gtag('consent', 'update', { analytics_storage: a, ad_storage: m, ad_user_data: m, ad_personalization: m });
    dataLayer.push({ event: 'kx_consent', consent: { analytics: c.analytics, marketing: c.marketing } });
  }
} catch (e) {}
`;
}

/**
 * Tells Klaviyo (and Meta advanced matching) who the shopper is, after they
 * typed their email. Only with marketing consent; GA4 never reads `user`.
 */
export function identify(email: string, source: string) {
  if (!consent()?.marketing || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
  dl().push({ event: "kx_identify", user: { email: email.trim().toLowerCase() }, identify_source: source });
  archLog({
    name: "kx_identify",
    detail: `Shopper identified from ${source} · dataLayer.push (email kept out of GA4)`,
    dests: destsFor(consent()).filter((d) => d.name.startsWith("Meta") || d.name.startsWith("Klaviyo")),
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

/** The same item from a product card, which carries only its first SKU. */
export function itemFromSummary(p: ProductSummary, extra: DLObject = {}): GAItem {
  return {
    item_id: p.sku,
    item_name: p.name,
    item_brand: p.brand,
    item_category: p.categoryName,
    item_group_id: `KX${String(p.id).padStart(4, "0")}`,
    price: pounds(p.price),
    quantity: 1,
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

export function newEventId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

/**
 * Pushes a GA4-shaped event. event_id rides along so the Meta and TikTok
 * browser events can be de-duplicated against server-side Conversions API
 * events later (purchase uses the order number, which the server also knows).
 */
export function track(event: string, ecommerce: DLObject, summary?: string, extra: DLObject = {}) {
  const c = consent();
  const analytics = !!c?.analytics;
  const eventId = event === "purchase" && ecommerce.transaction_id ? `purchase-${ecommerce.transaction_id}` : newEventId();
  // Clear the previous ecommerce object, as Google recommends.
  dl().push({ ecommerce: null });
  const obj = { event, event_id: eventId, ...extra, ecommerce };
  dl().push(obj);
  archLog({
    name: event,
    detail: (summary ? summary + " · " : "") + "dataLayer.push" + (TAGS.gtm_id ? ` → GTM ${TAGS.gtm_id}` : " (no GTM container set)"),
    data: obj,
    dests: [...destsFor(c), { name: "product_event", server: true, blocked: !analytics || !SERVER_EVENTS.has(event) }],
  });
  if (analytics && SERVER_EVENTS.has(event)) {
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

/** GA4 sign_up (and Meta/TikTok CompleteRegistration via GTM) when a sign-up is confirmed. */
export function trackSignUp(method: "email" | "sms", source: string) {
  track("sign_up", {}, `${method} · ${source}`, { method, signup_source: source });
}
