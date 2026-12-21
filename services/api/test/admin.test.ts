import pg from "pg";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Dashboard, OrderDetail } from "../src/domain/admin";
import type { ProductDetail } from "../src/domain/admin-catalogue";
import type { CustomerDetail, Marketing } from "../src/domain/admin-customers";
import type { Integrations } from "../src/domain/admin-integrations";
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
    await expect(query(`UPDATE customer SET source = 'import' WHERE id = 1`)).rejects.toThrow(/permission denied/);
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

  describe("customers and marketing (step 3)", () => {
    let ref: string;
    beforeAll(async () => {
      ref = (
        await superuser.query<{ customer_ref: string }>(
          `SELECT c.customer_ref FROM konnex.customer c JOIN konnex.customer_metrics m ON m.customer_id = c.id
            WHERE c.deleted_at IS NULL AND c.phone_e164 IS NOT NULL ORDER BY m.total_spend_pence DESC LIMIT 1`,
        )
      ).rows[0].customer_ref;
    });

    it("lists and searches customers, biggest spenders first", async () => {
      const all = (await call("GET", "/admin/customers", admin)).body as { customers: { ref: string; email: string; spend: number }[]; total: number; segments: unknown[] };
      expect(all.total).toBeGreaterThanOrEqual(2500);
      expect(all.customers[0].ref).toBe(ref);
      expect(all.customers[0].spend).toBeGreaterThanOrEqual(all.customers[1].spend);
      expect(all.segments.length).toBeGreaterThan(0);
      const byEmail = (await call("GET", `/admin/customers?q=${encodeURIComponent(all.customers[0].email)}`, admin)).body as typeof all;
      expect(byEmail.customers.map((c) => c.ref)).toContain(ref);
      const byRef = (await call("GET", `/admin/customers?q=${ref}`, admin)).body as typeof all;
      expect(byRef.customers.map((c) => c.ref)).toEqual([ref]);
      expect((await call("GET", "/admin/customers?segment=DROP", admin)).status).toBe(400);
    });

    it("shows a customer's whole picture", async () => {
      const c = (await call("GET", `/admin/customers/${ref}`, admin)).body as CustomerDetail;
      expect(c.ref).toBe(ref);
      expect(c.orders.length).toBeGreaterThan(0);
      expect(c.metrics?.orders).toBeGreaterThan(0);
      expect((await call("GET", "/admin/customers/00000000-0000-4000-8000-000000000000", admin)).status).toBe(404);
    });

    it("corrects consent with an admin-sourced row, a customer.changed event and an audit row", async () => {
      const before = (await call("GET", `/admin/customers/${ref}`, admin)).body as CustomerDetail;
      const flip = !before.current.email;
      const r = (await call("POST", `/admin/customers/${ref}/consent`, admin, { channel: "email", granted: flip })).body as CustomerDetail;
      expect(r.current.email).toBe(flip);
      expect(r.consent[0]).toMatchObject({ channel: "email", granted: flip, source: "admin" });
      expect(r.audit[0]).toMatchObject({ action: "customer.consent", before: { granted: !flip }, after: { granted: flip } });
      expect(bus.log.some((e) => e.type === "customer.changed" && e.aggregate === `customer#${ref}` && e.payload.reason === "consent")).toBe(true);
      // The same value again is a no-op.
      const again = (await call("POST", `/admin/customers/${ref}/consent`, admin, { channel: "email", granted: flip })).body as CustomerDetail;
      expect(again.consent.filter((x) => x.source === "admin").length).toBe(r.consent.filter((x) => x.source === "admin").length);
      await call("POST", `/admin/customers/${ref}/consent`, admin, { channel: "email", granted: !flip });
    });

    it("adds notes and re-syncs", async () => {
      const n = (await call("POST", `/admin/customers/${ref}/notes`, admin, { body: "Called about a late parcel." })).body as CustomerDetail;
      expect(n.notes[0]).toMatchObject({ author: "ops@example.com", body: "Called about a late parcel." });
      expect((await call("POST", `/admin/customers/${ref}/notes`, admin, { body: " " })).status).toBe(400);
      await call("POST", `/admin/customers/${ref}/resync`, admin);
      expect(bus.log.some((e) => e.type === "customer.changed" && e.payload.reason === "admin_resync")).toBe(true);
    });

    it("issues a goodwill code that checkout accepts, and expires it", async () => {
      const r = await call("POST", "/admin/discount-codes", admin, { percentOff: 15, days: 14, customerRef: ref });
      expect(r.status).toBe(201);
      const { code } = r.body as { code: string };
      expect(code).toMatch(/^SORRY-[A-Z2-9]{6}$/);
      const { checkDiscount } = await import("../src/domain/discount");
      expect(await checkDiscount(code, null)).toMatchObject({ ok: true, percentOff: 15 });
      expect(((await call("GET", `/admin/customers/${ref}`, admin)).body as CustomerDetail).codes[0].code).toBe(code);
      expect((await call("POST", `/admin/discount-codes/${code}/expire`, admin)).status).toBe(200);
      expect(await checkDiscount(code, null)).toMatchObject({ ok: false });
      expect((await call("POST", "/admin/discount-codes", admin, { percentOff: 80, days: 14 })).status).toBe(400);
      const open = (await call("POST", "/admin/discount-codes", admin, { percentOff: 10, days: 7, prefix: "xmas" })).body as { code: string };
      expect(open.code).toMatch(/^XMAS-/);
    });

    it("reports marketing and exports a segment's consented emails only", async () => {
      const m = (await call("GET", "/admin/marketing", admin)).body as Marketing;
      expect(m.campaigns.length).toBeGreaterThan(0);
      expect(m.segments.length).toBeGreaterThan(0);
      expect(m.codes.some((c) => c.code.startsWith("XMAS-"))).toBe(true);
      const ex = (await call("POST", "/admin/segments/champions/export", admin)).body as { rows: { ref: string; email: string }[] };
      expect(ex.rows.length).toBeGreaterThan(0);
      const ok = await superuser.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM konnex.customer c JOIN konnex.current_consent ce ON ce.customer_id = c.id AND ce.channel = 'email' AND ce.granted
          WHERE c.customer_ref = ANY($1::uuid[])`,
        [ex.rows.map((r) => r.ref)],
      );
      expect(ok.rows[0].n).toBe(ex.rows.length);
      const audit = (await call("GET", "/admin/audit", admin)).body as { entries: { action: string }[] };
      expect(audit.entries[0].action).toBe("segment.export");
    });

    it("edits a customer's profile and addresses, synced and audited", async () => {
      const guest = (await superuser.query<{ ref: string }>(
        `SELECT customer_ref::text AS ref FROM konnex.customer WHERE cognito_sub IS NULL AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`)).rows[0].ref;
      // A clean start, so a second local run still sees every field change.
      await superuser.query(`UPDATE konnex.customer SET first_name = 'Before', phone_e164 = NULL, date_of_birth = NULL WHERE customer_ref = $1`, [guest]);
      const before = (await call("GET", `/admin/customers/${guest}`, admin)).body as CustomerDetail;
      const email = `edited.${Date.now()}@example.com`;
      const r = await call("POST", `/admin/customers/${guest}/profile`, admin, {
        firstName: "Edited", lastName: before.lastName, email: email.toUpperCase(), phone: "+447700900123", dateOfBirth: "1980-05-17",
      });
      expect(r.status).toBe(200);
      expect((r.body as { changed: string[] }).changed).toEqual(expect.arrayContaining(["firstName", "email", "phone", "dateOfBirth"]));
      const after = (await call("GET", `/admin/customers/${guest}`, admin)).body as CustomerDetail;
      expect(after).toMatchObject({ firstName: "Edited", email, phone: "+447700900123", dateOfBirth: "1980-05-17" });
      expect(bus.log.some((e) => e.type === "customer.changed" && e.payload.reason === "admin_edit" && e.payload.customer_ref === guest)).toBe(true);
      expect(after.audit[0]).toMatchObject({ action: "customer.edit" });
      // Same values again: nothing changes.
      const again = await call("POST", `/admin/customers/${guest}/profile`, admin, { firstName: "Edited", lastName: before.lastName, email, phone: "+447700900123", dateOfBirth: "1980-05-17" });
      expect((again.body as { changed: string[] }).changed).toEqual([]);
      // Bad input, and an email another customer already has.
      expect((await call("POST", `/admin/customers/${guest}/profile`, admin, { firstName: "A", lastName: "B", email: "nope", phone: null, dateOfBirth: null })).status).toBe(400);
      expect((await call("POST", `/admin/customers/${guest}/profile`, admin, { firstName: "A", lastName: "B", email: "a@example.com", phone: "07700900123", dateOfBirth: null })).status).toBe(400);
      const other = (await superuser.query<{ email: string }>(`SELECT email::text AS email FROM konnex.customer WHERE customer_ref <> $1 AND deleted_at IS NULL LIMIT 1`, [guest])).rows[0].email;
      expect((await call("POST", `/admin/customers/${guest}/profile`, admin, { firstName: "Edited", lastName: before.lastName, email: other, phone: null, dateOfBirth: null })).status).toBe(409);

      // Addresses: add as default, edit, remove; a default always remains.
      const add = await call("POST", `/admin/customers/${guest}/addresses`, admin, { line1: "1 New Street", town: "Kendal", postcode: "la96bt", isDefault: true });
      expect(add.status).toBe(201);
      let d = (await call("GET", `/admin/customers/${guest}`, admin)).body as CustomerDetail;
      const added = d.addresses.find((a) => a.line1 === "1 New Street")!;
      expect(added).toMatchObject({ postcode: "LA9 6BT", isDefault: true });
      expect(d.addresses.filter((a) => a.isDefault)).toHaveLength(1);
      expect((await call("POST", `/admin/customers/${guest}/addresses/${added.id}`, admin, { line1: "2 New Street", town: "Kendal", postcode: "LA9 6BT", isDefault: true })).status).toBe(200);
      expect((await call("POST", `/admin/customers/${guest}/addresses`, admin, { line1: "x", town: "y", postcode: "12345" })).status).toBe(400);
      expect((await call("POST", `/admin/customers/${guest}/addresses/${added.id}/remove`, admin)).status).toBe(200);
      d = (await call("GET", `/admin/customers/${guest}`, admin)).body as CustomerDetail;
      expect(d.addresses.some((a) => a.id === added.id)).toBe(false);
      if (d.addresses.length) expect(d.addresses.filter((a) => a.isDefault)).toHaveLength(1);
      expect((await call("POST", `/admin/customers/${guest}/addresses/${added.id}/remove`, admin)).status).toBe(404);
    });

    it("leaves the sign-in email of a customer with a login alone", async () => {
      const [c] = (await superuser.query<{ ref: string; first_name: string; last_name: string }>(
        `SELECT customer_ref::text AS ref, first_name, last_name FROM konnex.customer WHERE cognito_sub IS NOT NULL AND deleted_at IS NULL LIMIT 1`)).rows;
      if (!c) return;
      const r = await call("POST", `/admin/customers/${c.ref}/profile`, admin, { firstName: c.first_name, lastName: c.last_name, email: `x.${Date.now()}@example.com`, phone: null, dateOfBirth: null });
      expect(r.status).toBe(409);
    });

    it("still can't delete customers or rewrite their history", async () => {
      await expect(query(`DELETE FROM customer WHERE id = 1`)).rejects.toThrow(/permission denied/);
      await expect(query(`UPDATE customer SET cognito_sub = NULL, deleted_at = now() WHERE id = 1`)).rejects.toThrow(/permission denied/);
      await expect(query(`DELETE FROM consent WHERE id = 1`)).rejects.toThrow(/permission denied/);
      await expect(query(`UPDATE discount_code SET percent_off = 50`)).rejects.toThrow(/permission denied/);
      await expect(query(`UPDATE address SET customer_id = 2 WHERE id = 1`)).rejects.toThrow(/permission denied/);
    });
  });

  describe("integrations (step 4)", () => {
    let custIssue: number, orderIssue: number, remoteOnly: number, ref: string;

    beforeAll(async () => {
      const c = await superuser.query<{ ref: string }>(`SELECT customer_ref::text AS ref FROM konnex.customer WHERE deleted_at IS NULL ORDER BY id LIMIT 1 OFFSET 7`);
      ref = c.rows[0].ref;
      const o = await superuser.query<{ n: string }>(`SELECT order_number AS n FROM konnex.orders ORDER BY id LIMIT 1`);
      const add = async (system: string, entity: string, id: string, problem: string) =>
        Number((await superuser.query<{ id: string }>(
          `INSERT INTO konnex.integration_issue (system, entity, entity_id, problem, detail) VALUES ($1, $2, $3, $4, '{"error":"test"}') RETURNING id`,
          [system, entity, id, problem])).rows[0].id);
      custIssue = await add("salesforce", "customer", ref, "sync_failed");
      orderIssue = await add("crm", "order", o.rows[0].n, "sync_failed");
      remoteOnly = await add("klaviyo", "customer", "not-a-konnex-ref", "missing_local");
      // The run limit counts the last 10 minutes; start each test run clean.
      await superuser.query(`DELETE FROM konnex.admin_audit WHERE action = 'integration.run'`);
    });

    it("lists open issues with their customer, link counts and the outbox", async () => {
      const r = (await call("GET", "/admin/integrations", admin)).body as Integrations;
      const ids = r.issues.map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([custIssue, orderIssue, remoteOnly]));
      expect(r.issues.find((i) => i.id === custIssue)!.customer?.ref).toBe(ref);
      expect(r.issues.find((i) => i.id === orderIssue)!.customer).not.toBeNull();
      expect(r.issues.find((i) => i.id === remoteOnly)!.customer).toBeNull();
      expect(r.systems.map((s) => s.system)).toEqual(expect.arrayContaining(["salesforce", "klaviyo"]));
      expect(r.customers).toBeGreaterThan(0);
      expect(r.outbox.pending).toBeGreaterThanOrEqual(0);
      const sf = (await call("GET", "/admin/integrations?system=salesforce&problem=sync_failed", admin)).body as Integrations;
      expect(sf.issues.every((i) => i.system === "salesforce" && i.problem === "sync_failed")).toBe(true);
      expect((await call("GET", "/admin/integrations?system=DROP", admin)).status).toBe(400);
    });

    it("retries a customer or order issue through the normal sync, and leaves it open until that works", async () => {
      expect((await call("POST", `/admin/integrations/issues/${custIssue}/retry`, admin)).status).toBe(200);
      expect(bus.log.some((e) => e.type === "customer.changed" && e.payload.reason === "admin_retry" && e.payload.issue_id === custIssue)).toBe(true);
      expect((await call("POST", `/admin/integrations/issues/${orderIssue}/retry`, admin)).status).toBe(200);
      const [i] = await query<{ resolved_at: Date | null }>(`SELECT resolved_at FROM integration_issue WHERE id = $1`, [custIssue]);
      expect(i.resolved_at).toBeNull();
      expect((await call("POST", `/admin/integrations/issues/${remoteOnly}/retry`, admin)).status).toBe(409);
      expect((await call("POST", "/admin/integrations/issues/999999999/retry", admin)).status).toBe(404);
    });

    it("dismisses an issue with a note, once", async () => {
      expect((await call("POST", `/admin/integrations/issues/${remoteOnly}/dismiss`, admin, { note: "" })).status).toBe(400);
      expect((await call("POST", `/admin/integrations/issues/${remoteOnly}/dismiss`, admin, { note: "Deleted the stray profile in Klaviyo" })).status).toBe(200);
      expect((await call("POST", `/admin/integrations/issues/${remoteOnly}/dismiss`, admin, { note: "again" })).status).toBe(409);
      const done = (await call("GET", "/admin/integrations?status=resolved", admin)).body as Integrations;
      expect(done.issues[0].id).toBe(remoteOnly);
      const audit = (await call("GET", "/admin/audit", admin)).body as { entries: { action: string; after: { note?: string } }[] };
      expect(audit.entries[0]).toMatchObject({ action: "integration.dismiss", after: { note: "Deleted the stray profile in Klaviyo" } });
    });

    it("asks for a reconcile or backfill through the outbox, at most three in ten minutes", async () => {
      expect((await call("POST", "/admin/integrations/runs", admin, { kind: "reconcile" })).status).toBe(202);
      const ev = bus.log.find((e) => e.type === "integration.run_requested");
      expect(ev?.payload).toMatchObject({ kind: "reconcile", requestedBy: "ops@example.com" });
      expect((await call("POST", "/admin/integrations/runs", admin, { kind: "backfill" })).status).toBe(400);
      expect((await call("POST", "/admin/integrations/runs", admin, { kind: "backfill", system: "klaviyo", limit: 50 })).status).toBe(202);
      expect((await call("POST", "/admin/integrations/runs", admin, { kind: "reconcile" })).status).toBe(202);
      expect((await call("POST", "/admin/integrations/runs", admin, { kind: "reconcile" })).status).toBe(429);
    });

    it("relays stuck outbox rows on demand", async () => {
      await superuser.query(`INSERT INTO konnex.event_outbox (aggregate_type, aggregate_id, event_type, payload) VALUES ('test', 'stuck', 'test.stuck', '{}')`);
      const r = (await call("POST", "/admin/integrations/outbox/relay", admin)).body as { relayed: number };
      expect(r.relayed).toBeGreaterThanOrEqual(1);
      expect(bus.log.some((e) => e.type === "test.stuck")).toBe(true);
    });

    it("can only close issues, not edit or delete them", async () => {
      await expect(query(`UPDATE integration_issue SET problem = 'sync_failed' WHERE id = $1`, [custIssue])).rejects.toThrow(/permission denied/);
      await expect(query(`DELETE FROM integration_issue WHERE id = $1`, [custIssue])).rejects.toThrow(/permission denied/);
      await expect(query(`INSERT INTO integration_run (kind, trigger, started_at, ok) VALUES ('reconcile', 'admin', now(), true)`)).rejects.toThrow(/permission denied/);
    });
  });

  it("404s an unknown order", async () => {
    expect((await call("GET", "/admin/orders/KX-999999999", admin)).status).toBe(404);
    expect((await call("GET", "/admin/orders/nope", admin)).status).toBe(404);
  });
});
