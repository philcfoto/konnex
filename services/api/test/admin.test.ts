import pg from "pg";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Dashboard, OrderDetail } from "../src/domain/admin";
import type { ProductDetail } from "../src/domain/admin-catalogue";
import { migrate } from "../src/migrate/runner";
import { closePool, query } from "../src/platform/db";
import { LocalEventBus, setEventBus } from "../src/platform/events";
import { groupsOf, router, type ApiRequest, type Claims } from "../src/platform/http";
import { adminRoutes } from "../src/routes/admin";

// The admin API against a seeded PostgreSQL, logged in as a konnex_admin_app
// member exactly as the AdminApi function is in AWS, so every query and
// write here also proves the role's grants (0013_admin.sql) are enough, and
// that it cannot write anything else. Skipped when DATABASE_URL is unset.
const DB = process.env.DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));
const ADMIN_LOGIN = "konnex_admin_ci";

describe("groupsOf", () => {
  it("reads Cognito's array and API Gateway's flattened string", () => {
    expect(groupsOf({ sub: "x", "cognito:groups": ["admin", "ops"] })).toEqual(["admin", "ops"]);
    expect(groupsOf({ sub: "x", "cognito:groups": "[admin ops]" })).toEqual(["admin", "ops"]);
    expect(groupsOf({ sub: "x", "cognito:groups": "admin" })).toEqual(["admin"]);
    expect(groupsOf({ sub: "x" })).toEqual([]);
    expect(groupsOf(null)).toEqual([]);
  });
});

describe.skipIf(!DB)("admin API against PostgreSQL, as the admin database user", () => {
  const bus = new LocalEventBus();
  const route = router(adminRoutes);
  const admin: Claims = { sub: "admin-sub-1", email: "ops@example.com", "cognito:groups": "[admin]" };
  const shopper: Claims = { sub: "shopper-sub-1", email: "shopper@example.com" };
  let superuser: pg.Client;

  beforeAll(async () => {
    superuser = new pg.Client({ connectionString: DB });
    await superuser.connect();
    await migrate(superuser, join(here, "../../../db/migrations"), { admin: ADMIN_LOGIN });
    // Locally there is no rds_iam; give the CI login a throwaway password.
    await superuser.query(`ALTER ROLE ${ADMIN_LOGIN} PASSWORD 'ci-only'`);
    const url = new URL(DB!);
    url.username = ADMIN_LOGIN;
    url.password = "ci-only";
    process.env.DATABASE_URL = url.toString();
    setEventBus(bus);
  });
  afterAll(async () => {
    process.env.DATABASE_URL = DB;
    await closePool();
    await superuser.end();
  });

  const call = (method: string, path: string, claims: Claims | null, body?: unknown) => {
    const url = new URL(path, "http://x");
    const req: ApiRequest = {
      method, path: url.pathname, params: {}, query: url.searchParams, headers: {},
      body: body === undefined ? null : JSON.stringify(body), claims,
    };
    return route(req);
  };

  it("needs a token, then the admin group", async () => {
    expect((await call("GET", "/admin/dashboard", null)).status).toBe(401);
    expect((await call("GET", "/admin/dashboard", shopper)).status).toBe(403);
    expect((await call("GET", "/admin/dashboard", admin)).status).toBe(200);
  });

  it("connects as the admin login, not the superuser", async () => {
    const [r] = await query<{ u: string }>(`SELECT current_user AS u`);
    expect(r.u).toBe(ADMIN_LOGIN);
  });

  it("builds the dashboard from the seeded orders", async () => {
    const r = await call("GET", "/admin/dashboard?days=90", admin);
    const d = r.body as Dashboard;
    expect(d.window.days).toBe(90);
    expect(d.byDay).toHaveLength(90);
    expect(d.kpis.orders).toBeGreaterThan(0);
    expect(d.kpis.revenue).toBe(d.byDay.reduce((s, x) => s + x.revenue, 0));
    expect(d.topProducts.length).toBeGreaterThan(0);
    expect((await call("GET", "/admin/dashboard?days=5", admin)).status).toBe(400);
  });

  it("lists and searches orders", async () => {
    const all = (await call("GET", "/admin/orders", admin)).body as { orders: { orderNumber: string; email: string }[]; total: number; pageSize: number };
    expect(all.orders).toHaveLength(all.pageSize);
    expect(all.total).toBeGreaterThan(all.pageSize);
    const first = all.orders[0];
    const byNumber = (await call("GET", `/admin/orders?q=${first.orderNumber.slice(3)}`, admin)).body as typeof all;
    expect(byNumber.orders.map((o) => o.orderNumber)).toContain(first.orderNumber);
    const byEmail = (await call("GET", `/admin/orders?q=${encodeURIComponent(first.email)}`, admin)).body as typeof all;
    expect(byEmail.orders.every((o) => o.email === first.email)).toBe(true);
    const delivered = (await call("GET", "/admin/orders?status=delivered", admin)).body as { orders: { status: string }[] };
    expect(delivered.orders.every((o) => o.status === "delivered")).toBe(true);
    expect((await call("GET", "/admin/orders?status=lost", admin)).status).toBe(400);
  });

  it("dispatches a paid order once, with its shipment, outbox event and audit row", async () => {
    const paid = (await superuser.query<{ order_number: string }>(`SELECT order_number FROM konnex.orders WHERE status = 'paid' ORDER BY id LIMIT 1`)).rows[0];
    if (!paid) return; // every seeded paid order was dispatched by earlier local runs
    const n = paid.order_number;
    expect((await call("POST", `/admin/orders/${n}/dispatch`, admin, { carrier: "Owl Post", trackingRef: "ABC123456" })).status).toBe(400);
    expect((await call("POST", `/admin/orders/${n}/dispatch`, shopper, { carrier: "DPD", trackingRef: "ABC123456" })).status).toBe(403);

    const r = await call("POST", `/admin/orders/${n}/dispatch`, admin, { carrier: "DPD", service: "next_day", trackingRef: "15501234567890" });
    expect(r.status).toBe(200);
    const o = r.body as OrderDetail;
    expect(o.status).toBe("dispatched");
    expect(o.canDispatch).toBe(false);
    expect(o.shipments.at(-1)).toMatchObject({ carrier: "DPD", service: "next_day", trackingRef: "15501234567890" });
    expect(o.events.map((e) => e.type)).toContain("order.dispatched");
    expect(o.audit[0]).toMatchObject({ actor: "ops@example.com", action: "order.dispatch", before: { status: "paid" } });
    expect(bus.log.some((e) => e.type === "order.dispatched" && e.aggregate === `order#${n}`)).toBe(true);

    const again = await call("POST", `/admin/orders/${n}/dispatch`, admin, { carrier: "DPD", trackingRef: "15501234567890" });
    expect(again.status).toBe(409);

    const detail = (await call("GET", `/admin/orders/${n}`, admin)).body as OrderDetail;
    expect(detail.orderNumber).toBe(n);
    const audit = (await call("GET", "/admin/audit", admin)).body as { entries: { entityId: string }[] };
    expect(audit.entries[0].entityId).toBe(n);
  });

  it("can't write outside what the console needs", async () => {
    await expect(query(`UPDATE customer SET first_name = 'x' WHERE id = 1`)).rejects.toThrow(/permission denied/);
    await expect(query(`DELETE FROM admin_audit`)).rejects.toThrow(/permission denied/);
    await expect(query(`UPDATE admin_audit SET action = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(query(`UPDATE orders SET total_pence = 0 WHERE id = 1`)).rejects.toThrow(/permission denied/);
  });

  describe("catalogue and stock (step 2)", () => {
    let slug: string;
    let sku: string;
    beforeAll(async () => {
      const r = (
        await superuser.query<{ slug: string; sku: string }>(
          `SELECT p.slug, v.sku FROM konnex.product p JOIN konnex.variant v ON v.product_id = p.id
            WHERE p.status = 'live' AND v.status = 'live' ORDER BY p.id DESC, v.id LIMIT 1`,
        )
      ).rows[0];
      slug = r.slug;
      sku = r.sku;
    });

    it("lists, searches and filters products", async () => {
      const all = (await call("GET", "/admin/products", admin)).body as { products: { slug: string; name: string; variants: number }[]; total: number; categories: unknown[] };
      expect(all.total).toBeGreaterThanOrEqual(100);
      expect(all.categories.length).toBeGreaterThan(0);
      const bySku = (await call("GET", `/admin/products?q=${sku}`, admin)).body as typeof all;
      expect(bySku.products.map((p) => p.slug)).toEqual([slug]);
      expect((await call("GET", "/admin/products?status=deleted", admin)).status).toBe(400);
      expect((await call("GET", "/admin/products", shopper)).status).toBe(403);
    });

    it("edits a product's copy and status, with an audit row and an outbox event", async () => {
      const before = (await call("GET", `/admin/products/${slug}`, admin)).body as ProductDetail;
      const tagline = `Admin test ${Date.now()}`;
      const r = await call("POST", `/admin/products/${slug}`, admin, { tagline, status: "draft" });
      expect(r.status).toBe(200);
      const after = r.body as ProductDetail;
      expect(after).toMatchObject({ tagline, status: "draft", name: before.name });
      expect(after.audit[0]).toMatchObject({ action: "product.update", before: { status: before.status }, after: { status: "draft", tagline } });
      expect(bus.log.some((e) => e.type === "product.changed" && e.aggregate === `product#${slug}`)).toBe(true);
      // Back to live, and the storefront's catalogue shows it again.
      await call("POST", `/admin/products/${slug}`, admin, { status: "live" });
      expect((await call("POST", `/admin/products/${slug}`, admin, { name: "x" })).status).toBe(400);
      expect((await call("POST", `/admin/products/${slug}`, admin, { slug: "other" })).status).toBe(200); // unknown keys are dropped
    });

    it("changes a price and keeps the old one as history", async () => {
      const before = (await call("GET", `/admin/products/${slug}`, admin)).body as ProductDetail;
      const old = before.variants.find((v) => v.sku === sku)!.price!;
      const next = old + 100;
      expect((await call("POST", `/admin/variants/${sku}/price`, admin, { amount: next, was: next - 1 })).status).toBe(400);
      const r = (await call("POST", `/admin/variants/${sku}/price`, admin, { amount: next, was: old + 500 })).body as ProductDetail;
      expect(r.variants.find((v) => v.sku === sku)).toMatchObject({ price: next, was: old + 500 });
      expect(r.priceHistory[0]).toMatchObject({ sku, amount: old });
      const open = await superuser.query(`SELECT count(*)::int AS n FROM konnex.price pr JOIN konnex.variant v ON v.id = pr.variant_id WHERE v.sku = $1 AND pr.valid_to IS NULL`, [sku]);
      expect(open.rows[0].n).toBe(1);
    });

    it("books stock in and out, and never below what checkout has reserved", async () => {
      const before = ((await call("GET", `/admin/products/${slug}`, admin)).body as ProductDetail).variants.find((v) => v.sku === sku)!;
      const r = (await call("POST", `/admin/variants/${sku}/stock`, admin, { warehouse: "DC1", quantity: 12, reason: "receipt", reference: "PO-1001" })).body as ProductDetail;
      expect(r.variants.find((v) => v.sku === sku)!.onHand).toBe(before.onHand + 12);
      expect(r.movements[0]).toMatchObject({ sku, quantity: 12, reason: "receipt", reference: "PO-1001", warehouse: "DC1" });
      expect(bus.log.some((e) => e.type === "stock.adjusted" && e.aggregate === `product#${slug}`)).toBe(true);
      const tooMany = await call("POST", `/admin/variants/${sku}/stock`, admin, { warehouse: "DC1", quantity: -(before.onHand + 13 - before.reserved) - 1, reason: "adjustment" });
      expect(tooMany.status).toBe(409);
      expect((await call("POST", `/admin/variants/${sku}/stock`, admin, { warehouse: "DC1", quantity: 0, reason: "adjustment" })).status).toBe(400);
      expect((await call("POST", `/admin/variants/${sku}/stock`, admin, { warehouse: "DC1", quantity: 1, reason: "sale" })).status).toBe(400);
      expect((await call("POST", `/admin/variants/${sku}/stock`, admin, { warehouse: "NOPE", quantity: 1, reason: "adjustment" })).status).toBe(404);
    });

    it("still can't touch what the console doesn't edit", async () => {
      await expect(query(`UPDATE product SET slug = 'x' WHERE id = 1`)).rejects.toThrow(/permission denied/);
      await expect(query(`UPDATE stock_level SET reserved = 0`)).rejects.toThrow(/permission denied/);
      await expect(query(`DELETE FROM price`)).rejects.toThrow(/permission denied/);
      await expect(query(`UPDATE price SET amount_pence = 1`)).rejects.toThrow(/permission denied/);
    });
  });

  it("404s an unknown order", async () => {
    expect((await call("GET", "/admin/orders/KX-999999999", admin)).status).toBe(404);
    expect((await call("GET", "/admin/orders/nope", admin)).status).toBe(404);
  });
});
