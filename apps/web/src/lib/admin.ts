import "server-only";
import { cookies } from "next/headers";
import { api, ApiError } from "@/lib/api";
import { peekClaims } from "@/lib/auth";
import { ID_TOKEN_COOKIE } from "@/lib/session";

// The admin console calls the admin routes of the Konnex API with the
// signed-in user's Cognito ID token. API Gateway's JWT authoriser checks
// the token and the admin function checks the "admin" group; the group
// test here only decides what to show, it protects nothing by itself.

export type AdminGate =
  | { state: "ok"; token: string; email: string | null }
  | { state: "signed-out" }
  | { state: "forbidden"; email: string | null };

export async function adminGate(): Promise<AdminGate> {
  const token = (await cookies()).get(ID_TOKEN_COOKIE)?.value;
  const claims = token ? peekClaims(token) : null;
  if (!token || !claims || (claims.exp && claims.exp * 1000 < Date.now())) return { state: "signed-out" };
  const groups = claims["cognito:groups"] ?? [];
  if (!groups.includes("admin")) return { state: "forbidden", email: claims.email ?? null };
  return { state: "ok", token, email: claims.email ?? null };
}

/** An admin API call; a 401 or 403 becomes a gate state the page can show. */
type Denied = Exclude<AdminGate, { state: "ok" }>;

export async function adminApi<T>(gate: Extract<AdminGate, { state: "ok" }>, path: string, body?: unknown): Promise<T | Denied> {
  try {
    return await api<T>(path, { token: gate.token, ...(body === undefined ? {} : { body }) });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return { state: "signed-out" };
    if (e instanceof ApiError && e.status === 403) return { state: "forbidden", email: gate.email };
    throw e;
  }
}

export const isGate = (v: unknown): v is Denied =>
  !!v && typeof v === "object" && "state" in v && ["signed-out", "forbidden"].includes((v as { state: string }).state);

// Shapes the admin API returns (services/api/src/domain/admin.ts).
export type Dashboard = {
  window: { days: number; from: string; to: string };
  kpis: { revenue: number; orders: number; aov: number; customersNew: number; signups: number; revenuePrev: number; ordersPrev: number };
  byStatus: { status: string; orders: number }[];
  byDay: { day: string; revenue: number; orders: number }[];
  byChannel: { channel: string; revenue: number; orders: number }[];
  topProducts: { product: string; units: number; revenue: number }[];
  lowStock: { sku: string; product: string; option: string; available: number; daysOfCover: number | null }[];
  toDispatch: number;
  integration: { openIssues: number; outboxPending: number; outboxOldestMinutes: number | null };
};

export type OrderRow = { orderNumber: string; placedAt: string; status: string; customer: string; email: string; channel: string; items: number; total: number };
export type OrderList = { orders: OrderRow[]; total: number; page: number; pageSize: number };

export type AuditRow = { at: string; actor: string; action: string; entity: string; entityId: string; before: unknown; after: unknown };

export type OrderDetail = {
  orderNumber: string; status: string; placedAt: string; channel: string;
  totals: { subtotal: number; discount: number; delivery: number; total: number; vat: number };
  discountCode: string | null; utm: { source: string | null; medium: string | null; campaign: string | null };
  shipTo: Record<string, string | undefined>;
  customer: { ref: string; name: string; email: string; phone: string | null; since: string; orders: number };
  lines: { sku: string; name: string; qty: number; unitPrice: number; lineTotal: number; returned: number }[];
  payments: { provider: string; ref: string; status: string; amount: number; refunded: number; at: string }[];
  shipments: { carrier: string; service: string; trackingRef: string; dispatchedAt: string; deliveredAt: string | null }[];
  returns: { sku: string; qty: number; reason: string; refund: number; receivedAt: string }[];
  events: { type: string; at: string; relayedAt: string | null }[];
  audit: AuditRow[];
  canDispatch: boolean;
};

export const ORDER_STATUSES = ["pending_payment", "paid", "dispatched", "delivered", "cancelled", "returned", "part_returned"] as const;
export const CARRIERS = ["Royal Mail", "DPD", "Evri", "DHL"] as const;

export const label = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const dt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const d = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
export const when = (iso: string) => dt.format(new Date(iso));
export const day = (iso: string) => d.format(new Date(iso));

// Step 2: catalogue and stock.
export const PRODUCT_STATUSES = ["draft", "live", "archived"] as const;
export type ProductRow = {
  slug: string; name: string; brand: string; category: string | null; status: string; isNew: boolean;
  variants: number; priceFrom: number | null; priceTo: number | null; available: number; updatedAt: string;
};
export type ProductList = { products: ProductRow[]; total: number; page: number; pageSize: number; categories: { slug: string; name: string }[] };
export type ProductDetail = {
  slug: string; name: string; brand: string; categories: string[]; gender: string | null; tagline: string | null; description: string | null;
  status: string; isNew: boolean; rating: number | null; reviewCount: number; updatedAt: string;
  variants: { sku: string; colour: string; size: string; status: string; price: number | null; was: number | null; vatRateBp: number | null; onHand: number; reserved: number; available: number; sold90d: number }[];
  warehouses: { code: string; name: string }[];
  movements: { at: string; sku: string; warehouse: string; quantity: number; reason: string; reference: string | null }[];
  priceHistory: { sku: string; amount: number; was: number | null; from: string; to: string | null }[];
  audit: AuditRow[];
};

/** "12.50" or "£12.50" to 1250 pence; null when blank or not a price. */
export function toPence(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim().replace(/^£/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
export const pounds = (pence: number | null) => (pence == null ? "" : (pence / 100).toFixed(2));

// Step 3: customers and marketing (services/api/src/domain/admin-customers.ts).
export type CustomerRow = {
  ref: string; name: string; email: string; segment: string | null; orders: number; spend: number;
  lastOrderAt: string | null; emailOk: boolean; smsOk: boolean; salesforce: boolean; klaviyo: boolean; since: string;
};
export type CustomerList = { customers: CustomerRow[]; total: number; page: number; pageSize: number; segments: { code: string; name: string }[] };
export type CustomerDetail = {
  ref: string; firstName: string; lastName: string; email: string; phone: string | null; dateOfBirth: string | null; source: string;
  since: string; hasLogin: boolean;
  metrics: { orders: number; spend: number; aov: number | null; firstOrderAt: string | null; lastOrderAt: string | null; segment: string | null; r: number | null; f: number | null; m: number | null } | null;
  segments: string[];
  addresses: { id: number; line1: string; line2: string | null; town: string; county: string | null; postcode: string; lines: string; isDefault: boolean }[];
  consent: { channel: string; granted: boolean; source: string; at: string }[];
  current: { email: boolean; sms: boolean };
  orders: { orderNumber: string; placedAt: string; status: string; total: number; channel: string }[];
  notes: { author: string; body: string; at: string }[];
  cases: { caseNumber: string | null; subject: string | null; status: string | null; isClosed: boolean; openedAt: string | null }[];
  externalRefs: { system: string; externalId: string; syncedAt: string }[];
  codes: { code: string; kind: string; percentOff: number; expiresAt: string; redeemedAt: string | null }[];
  campaigns: { campaign: string; sentAt: string; opened: boolean; clicked: boolean }[];
  issues: { system: string; problem: string; foundAt: string; resolved: boolean }[];
  audit: AuditRow[];
};
export type Marketing = {
  campaigns: { code: string; name: string; channel: string; kind: string; sends: number; opens: number; clicks: number; orders: number; revenue: number }[];
  segments: { segment: string; customers: number; spend: number; avgSpend: number; avgOrders: number }[];
  signups: { channel: string; source: string; total: number; confirmed: number; last30: number }[];
  consent: { channel: string; granted: number; total: number }[];
  codes: { code: string; kind: string; percentOff: number; customer: string | null; issuedAt: string; expiresAt: string; redeemedAt: string | null }[];
  codeSummary: { kind: string; issued: number; redeemed: number; live: number }[];
};

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SEGMENT_RE = /^[a-z_]{2,40}$/;
export const CODE_RE = /^[A-Z0-9-]{4,20}$/;
export const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : "–");
/** Live, used or expired, for a discount code. */
export const codeState = (c: { expiresAt: string; redeemedAt: string | null }) =>
  c.redeemedAt ? "used" : new Date(c.expiresAt) <= new Date() ? "expired" : "live";

// Step 4: integrations (services/api/src/domain/admin-integrations.ts).
export type IssueRow = {
  id: number; system: string; entity: string; entityId: string; problem: string; detail: Record<string, unknown>;
  foundAt: string; resolvedAt: string | null; customer: { ref: string; name: string } | null;
};
export type Integrations = {
  systems: { system: string; linked: number; open: number }[];
  customers: number;
  byProblem: { system: string; problem: string; open: number }[];
  issues: IssueRow[];
  total: number;
  outbox: { pending: number; oldestMinutes: number | null; byType: { type: string; pending: number }[]; recent: { type: string; aggregate: string; at: string; relayedAt: string | null }[] };
  runs: { kind: string; system: string | null; trigger: string; requestedBy: string | null; startedAt: string; finishedAt: string; ok: boolean; result: unknown }[];
};
export const PROBLEMS: Record<string, string> = {
  missing_remote: "Missing in the other system",
  missing_local: "Not a Konnex customer",
  field_mismatch: "Details differ",
  sync_failed: "Sync failed",
};
export const SYSTEM_NAMES: Record<string, string> = { salesforce: "Salesforce", klaviyo: "Klaviyo", crm: "CRM (order sync)" };
export const systemName = (s: string) => SYSTEM_NAMES[s] ?? label(s);
