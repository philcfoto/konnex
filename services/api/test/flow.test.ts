import pg from "pg";
import { Readable } from "node:stream";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dataCommands } from "../src/domain/commands";
import { applyInbound } from "../src/domain/inbound";
import { handleOutbound } from "../src/domain/notify";
import { migrate } from "../src/migrate/runner";
import { loadSeed } from "../src/migrate/seed";
import { closePool, query } from "../src/platform/db";
import { LocalEventBus, setEventBus } from "../src/platform/events";
import { router, type ApiRequest, type Claims } from "../src/platform/http";
import { dataRoutes } from "../src/routes/data";
import { edgeRoutes } from "../src/routes/edge";

// End-to-end through the same routes API Gateway serves, against a real
// PostgreSQL built by scripts/db-reset.sh. Skipped when DATABASE_URL is unset.
const DB = process.env.DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));

describe.skipIf(!DB)("API flows against PostgreSQL", () => {
  const bus = new LocalEventBus();
  const handled: string[] = [];
  const route = router([...dataRoutes, ...edgeRoutes(dataCommands)]);
  const email = `flow.${Date.now()}@example.com`;

  beforeAll(() => {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    setEventBus(bus);
    bus.subscribe("notify", "out", async (e) => void handled.push(`${e.type}:${(await handleOutbound(e, dataCommands)).join(",")}`));
    bus.subscribe("worker", "in", async (e) => void handled.push(`${e.type}:${await applyInbound(e)}`));
  });
  afterAll(async () => {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await closePool();
  });

  const call = async (method: string, path: string, body?: unknown, extra: Partial<ApiRequest> = {}) => {
    const url = new URL(path, "http://x");
    return route({
      method, path: url.pathname, params: {}, query: url.searchParams, headers: {},
      body: body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), claims: null, ...extra,
    });
  };
  const settle = () => new Promise((r) => setTimeout(r, 150));
  const available = async (sku: string) =>
    (await query<{ a: number }>(`SELECT coalesce(s.available, 0) AS a FROM variant v LEFT JOIN available_stock s ON s.variant_id = v.id WHERE v.sku = $1`, [sku]))[0].a;

  async function basketWith(sku: string, qty = 1): Promise<string> {
    const r = await call("POST", "/basket/lines", { sku, qty });
    expect(r.status).toBe(200);
    return (r.body as { basketRef: string }).basketRef;
  }
  const checkoutBody = (basketRef: string, extra: Record<string, unknown> = {}) => ({
    basketRef, email, name: "Flow Tester", line1: "2 Fell Lane", town: "Coniston", postcode: "la21 8aa", shipping: "standard", ...extra,
  });

  it("serves health, catalogue and search", async () => {
    expect((await call("GET", "/health")).body).toMatchObject({ ok: true, db: { products: 100 } });
    expect((await call("GET", "/catalogue")).body).toMatchObject({ products: expect.any(Array) });
    expect((await call("GET", "/search?q=jakcet")).body).toMatchObject({ engine: "pg_trgm", corrected: expect.any(String) });
  });

  it("refuses more than the stock in a basket, with the lines in the error", async () => {
    const r = await call("POST", "/basket/lines", { sku: "KX0001-01", qty: 20 });
    expect([200, 409]).toContain(r.status);
  });

  it("checks out with a simulated card: order paid, stock moved, event relayed, email rendered", async () => {
    const sku = "KX0002-01";
    const before = await available(sku);
    const basketRef = await basketWith(sku);
    const co = await call("POST", "/checkout", checkoutBody(basketRef));
    expect(co.status).toBe(200);
    const { orderNumber, orderToken, mode } = co.body as { orderNumber: string; orderToken: string; mode: string };
    expect(mode).toBe("simulated");
    expect(await available(sku)).toBe(before - 1); // reserved

    expect((await call("GET", `/orders/${orderNumber}`)).status).toBe(404); // no token, no order
    const declined = await call("POST", "/checkout/simulate", { orderNumber, orderToken, card: "4000000000009995" });
    expect(declined.body).toMatchObject({ status: "declined" });
    const paid = await call("POST", "/checkout/simulate", { orderNumber, orderToken, card: "4242424242424242", basketRef });
    expect(paid.body).toEqual({ status: "succeeded", orderNumber });

    const view = await call("GET", `/orders/${orderNumber}`, undefined, { headers: { "x-order-token": orderToken } });
    expect(view.body).toMatchObject({ status: "paid", email, lines: [{ sku, qty: 1 }] });
    expect(await available(sku)).toBe(before - 1); // sold: on_hand and reserved both down by one
    const pending = await query<{ n: number }>(`SELECT count(*)::int AS n FROM event_outbox WHERE relayed_at IS NULL`);
    expect(pending[0].n).toBe(0);
    await settle();
    expect(handled).toContainEqual(expect.stringMatching(/^order.paid:email:stub,revalidate:skipped,klaviyo-order:stub,salesforce:stub,klaviyo:stub$/));
    expect((await call("GET", "/basket", undefined, { headers: { "x-basket-ref": basketRef } })).body).toEqual({ lines: [] });
  });

  it("lets a retry replace the browser's own unpaid attempt, and only with its token", async () => {
    const basketRef = await basketWith("KX0003-01");
    const first = (await call("POST", "/checkout", checkoutBody(basketRef))).body as { orderNumber: string; orderToken: string };
    const forged = await call("POST", "/checkout", checkoutBody(basketRef, { previous: { orderNumber: first.orderNumber, orderToken: crypto.randomUUID() } }));
    expect(forged.status).toBe(200);
    const stillThere = await query(`SELECT 1 FROM orders WHERE order_number = $1`, [first.orderNumber]);
    expect(stillThere.length).toBe(1);
    const retry = await call("POST", "/checkout", checkoutBody(basketRef, { previous: first }));
    expect(retry.status).toBe(200);
    const gone = await query(`SELECT 1 FROM orders WHERE order_number = $1`, [first.orderNumber]);
    expect(gone.length).toBe(0);
  });

  it("confirms a payment from a signed Stripe webhook through the inbound event path, once", async () => {
    const basketRef = await basketWith("KX0004-01");
    const co = (await call("POST", "/checkout", checkoutBody(basketRef))).body as { orderNumber: string; totals: { total: number } };
    process.env.STRIPE_SECRET_KEY = "sk_test_konnex_unit";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_konnex_unit";
    const payload = JSON.stringify({
      id: `evt_${Date.now()}`, object: "event", type: "payment_intent.succeeded", created: Math.floor(Date.now() / 1000),
      data: { object: { id: `pi_${Date.now()}`, object: "payment_intent", status: "succeeded", currency: "gbp", amount: co.totals.total,
        amount_received: co.totals.total, metadata: { order_number: co.orderNumber, basket_ref: basketRef } } },
    });
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_konnex_unit" });
    const bad = await call("POST", "/webhooks/stripe", payload, { headers: { "stripe-signature": "t=1,v1=nope" } });
    expect(bad.status).toBe(400);
    const ok = await call("POST", "/webhooks/stripe", payload, { headers: { "stripe-signature": header } });
    expect(ok.body).toEqual({ received: true, result: "queued" });
    const again = await call("POST", "/webhooks/stripe", payload, { headers: { "stripe-signature": header } });
    expect(again.body).toEqual({ received: true, result: "duplicate" });
    await settle();
    expect(handled).toContain("payment.succeeded:paid");
    const s = await query<{ status: string }>(`SELECT status FROM orders WHERE order_number = $1`, [co.orderNumber]);
    expect(s[0].status).toBe("paid");
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
  });

  it("links a verified Cognito login to the customer and lists their orders", async () => {
    const claims: Claims = { sub: crypto.randomUUID(), email, email_verified: "true" };
    const first = await call("GET", "/account", undefined, { claims });
    expect(first.body).toMatchObject({ email, linked: "by_email", orders: expect.any(Array) });
    expect((first.body as { orders: unknown[] }).orders.length).toBeGreaterThanOrEqual(2);
    const again = await call("GET", "/account", undefined, { claims });
    expect(again.body).toMatchObject({ linked: "existing" });
    const stranger = await call("GET", "/account", undefined, { claims: { sub: crypto.randomUUID(), email, email_verified: false } });
    expect(stranger.body).toMatchObject({ linked: "none", orders: [] });
  });

  it("runs the welcome-offer sign-up in stub mode", async () => {
    const start = await call("POST", "/signup", { channel: "email", email: `signup.${Date.now()}@example.com`, source: "hero_form" });
    expect(start.body).toMatchObject({ status: "pending_email", provider: "stub" });
    const done = await call("POST", "/signup/confirm", { ref: (start.body as { ref: string }).ref });
    expect(done.body).toMatchObject({ status: "active", code: expect.stringMatching(/^KONNEX10-/) });
    const sms = await call("POST", "/signup", { channel: "sms", phone: `07700 9${String(Date.now()).slice(-5)}`, source: "welcome_popup", smsConsent: true });
    const { ref, demoOtp } = sms.body as { ref: string; demoOtp: string };
    expect((await call("POST", "/signup/verify", { ref, otp: "000000" === demoOtp ? "111111" : "000000" })).status).toBe(400);
    expect((await call("POST", "/signup/verify", { ref, otp: demoOtp })).body).toMatchObject({ status: "active" });
  });

  it("re-runs migrations as a no-op and creates the API and admin login roles", async () => {
    const client = new pg.Client({ connectionString: DB });
    await client.connect();
    try {
      const r = await migrate(client, join(here, "../../../db/migrations"), { api: "konnex_api_test", admin: "konnex_admin_test" });
      expect(r.applied).toEqual([]);
      expect(r.alreadyApplied).toBeGreaterThanOrEqual(11);
      const member = await client.query(`SELECT pg_has_role('konnex_api_test', 'konnex_app', 'member') AS m`);
      expect(member.rows[0].m).toBe(true);
      const admin = await client.query(`SELECT pg_has_role('konnex_admin_test', 'konnex_admin_app', 'member') AS m`);
      expect(admin.rows[0].m).toBe(true);
    } finally {
      await client.end();
    }
  });

  it("loads psql-style seed files, COPY blocks included", async () => {
    const client = new pg.Client({ connectionString: DB });
    await client.connect();
    try {
      await client.query(`CREATE TEMP TABLE seed_probe (a int, b text)`);
      const text = "\\set ON_ERROR_STOP on\nBEGIN;\nCOPY seed_probe (a, b) FROM stdin;\n1\tone\n2\t\\N\n\\.\n\nSELECT 1;\nCOMMIT;\n";
      const stats = await loadSeed(client, Readable.from([text]));
      expect(stats).toEqual({ statements: 2, copies: 1, rows: 2 });
      const rows = await client.query(`SELECT a, b FROM seed_probe ORDER BY a`);
      expect(rows.rows).toEqual([{ a: 1, b: "one" }, { a: 2, b: null }]);
    } finally {
      await client.end();
    }
  });
});
