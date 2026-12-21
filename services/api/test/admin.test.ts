import pg from "pg";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Dashboard, OrderDetail } from "../src/domain/admin";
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

  it("404s an unknown order", async () => {
    expect((await call("GET", "/admin/orders/KX-999999999", admin)).status).toBe(404);
    expect((await call("GET", "/admin/orders/nope", admin)).status).toBe(404);
  });
});
