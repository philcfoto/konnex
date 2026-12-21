import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dataCommands } from "../src/domain/commands";
import { queueWelcomeReminders } from "../src/domain/crm";
import { salesforceToInbound } from "../src/domain/crm-inbound";
import { applyInbound } from "../src/domain/inbound";
import { handleOutbound } from "../src/domain/notify";
import { runBackfill, runReconcile } from "../src/domain/reconcile";
import { resetSalesforceSession } from "../src/integrations/salesforce";
import { contactChangeEvent, startFakeVendors } from "../src/local/fake-vendors";
import { closePool, query } from "../src/platform/db";
import { LocalEventBus, setEventBus, type EventRecord } from "../src/platform/events";
import { relayOutbox } from "../src/platform/outbox";
import { router, type ApiRequest } from "../src/platform/http";
import { dataRoutes } from "../src/routes/data";
import { edgeRoutes } from "../src/routes/edge";

// Phase 4 end to end: PostgreSQL -> outbox -> event table -> sync worker ->
// Salesforce and Klaviyo (fake HTTP servers speaking their APIs), and back:
// Salesforce CDC, Klaviyo unsubscribe webhook, Twilio STOP. Skipped without
// DATABASE_URL, like the phase 3 flow tests.
const DB = process.env.DATABASE_URL;
const VENDOR_KEYS = [
  "SALESFORCE_LOGIN_URL", "SALESFORCE_CLIENT_ID", "SALESFORCE_CLIENT_SECRET", "SALESFORCE_INTEGRATION_USER_ID", "KLAVIYO_API_URL",
  "KLAVIYO_PRIVATE_KEY", "KLAVIYO_CUSTOMERS_LIST_ID", "KLAVIYO_WEBHOOK_SECRET", "TWILIO_API_URL", "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID", "TWILIO_FROM", "TWILIO_WEBHOOK_URL",
];

describe.skipIf(!DB)("phase 4: CRM and marketing sync", () => {
  let fakes: Awaited<ReturnType<typeof startFakeVendors>>;
  const bus = new LocalEventBus();
  const results: { type: string; result: string }[] = [];
  const failures: string[] = [];
  const route = router([...dataRoutes, ...edgeRoutes(dataCommands)]);
  const stamp = Date.now();

  beforeAll(async () => {
    fakes = await startFakeVendors();
    Object.assign(process.env, fakes.env, { KLAVIYO_WEBHOOK_SECRET: "kl-secret" });
    delete process.env.KLAVIYO_PUBLIC_KEY; // forms in stub mode; server-side sync live
    resetSalesforceSession();
    setEventBus(bus);
    bus.subscribe("notify", "out", async (e) => {
      try {
        results.push({ type: e.type, result: (await handleOutbound(e, dataCommands)).join(",") });
      } catch (err) {
        failures.push(`${e.type}:${String(err)}`);
        throw err;
      }
    });
    bus.subscribe("worker", "in", async (e) => void results.push({ type: e.type, result: await applyInbound(e) }));
  });
  afterAll(async () => {
    for (const k of VENDOR_KEYS) delete process.env[k];
    await fakes.close();
    await closePool();
  });

  const call = async (method: string, path: string, body?: unknown, extra: Partial<ApiRequest> = {}) => {
    const url = new URL(path, "http://x");
    return route({
      method, path: url.pathname, params: {}, query: url.searchParams, headers: {},
      body: body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), claims: null, ...extra,
    });
  };
  /** Waits for the in-process stream to drain (consumers run after each put). */
  const until = async (check: () => boolean | Promise<boolean>, what: string) => {
    for (let i = 0; i < 60; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${what}; failures: ${failures.join(" | ")}`);
  };
  const skuInStock = async () =>
    (await query<{ sku: string }>(
      `SELECT v.sku FROM variant v JOIN available_stock s ON s.variant_id = v.id WHERE s.available > 5 ORDER BY v.sku DESC LIMIT 1`))[0].sku;

  async function checkout(email: string, extra: Record<string, unknown> = {}) {
    const b = await call("POST", "/basket/lines", { sku: await skuInStock(), qty: 1 });
    const basketRef = (b.body as { basketRef: string }).basketRef;
    const co = await call("POST", "/checkout", {
      basketRef, email, name: "Crm Tester", line1: "3 Beck Side", town: "Keswick", postcode: "CA12 5AA", shipping: "standard", ...extra,
    });
    expect(co.status).toBe(200);
    return { basketRef, ...(co.body as { orderNumber: string; orderToken: string }) };
  }
  const refFor = async (email: string) =>
    (await query<{ ref: string }>(`SELECT customer_ref::text AS ref FROM customer WHERE email = $1 AND deleted_at IS NULL`, [email]))[0].ref;
  const consent = async (ref: string, channel: string) =>
    (await query<{ granted: boolean; source: string }>(
      `SELECT cc.granted, cc.source FROM current_consent cc JOIN customer cu ON cu.id = cc.customer_id
        WHERE cu.customer_ref::text = $1 AND cc.channel = $2`, [ref, channel]))[0];

  const gateEmail = `gate.${stamp}@example.com`;

  it("GATE: a new customer reaches Salesforce and Klaviyo with the same customer id", async () => {
    await checkout(gateEmail, { marketingEmail: true });
    const ref = await refFor(gateEmail);
    await until(() => fakes.state.contacts.has(ref) && [...fakes.state.profiles.values()].some((p) => p.attributes.external_id === ref), "both vendors");

    const contact = fakes.state.contacts.get(ref)!;
    const profile = [...fakes.state.profiles.values()].find((p) => p.attributes.external_id === ref)!;
    expect(contact).toMatchObject({ Konnex_Customer_Id__c: ref, Email: gateEmail, HasOptedOutOfEmail: false, LastName: "Tester" });
    expect(profile.attributes).toMatchObject({ external_id: ref, email: gateEmail, properties: { konnex_customer_ref: ref } });

    await until(async () => (await query(`SELECT 1 FROM external_ref x JOIN customer c ON c.id = x.customer_id WHERE c.customer_ref::text = $1`, [ref])).length === 2, "external_ref rows");
    const links = await query<{ system: string; external_id: string }>(
      `SELECT x.system, x.external_id FROM external_ref x JOIN customer c ON c.id = x.customer_id WHERE c.customer_ref::text = $1 ORDER BY 1`, [ref]);
    expect(links).toEqual([{ system: "klaviyo", external_id: profile.id }, { system: "salesforce", external_id: contact.Id }]);
    // Consent captured at checkout goes to Klaviyo's customers list.
    expect(fakes.state.subscriptions).toContainEqual({ email: gateEmail, consent: "SUBSCRIBED", list: "FakeList" });
  });

  it("updates summary fields and tells Klaviyo about the order when it is paid", async () => {
    const email = `paid.${stamp}@example.com`;
    const co = await checkout(email);
    const ref = await refFor(email);
    await until(() => fakes.state.contacts.has(ref), "contact");
    expect(fakes.state.contacts.get(ref)!.Konnex_Order_Count__c).toBe(0);
    const paid = await call("POST", "/checkout/simulate", { orderNumber: co.orderNumber, orderToken: co.orderToken, card: "4242424242424242" });
    expect(paid.body).toMatchObject({ status: "succeeded" });
    await until(() => fakes.state.contacts.get(ref)!.Konnex_Order_Count__c === 1, "order count 1");
    expect(fakes.state.contacts.get(ref)!.Konnex_Lifetime_Value__c).toBeGreaterThan(0);
    expect(fakes.state.klaviyoEvents).toContainEqual(expect.objectContaining({ unique_id: co.orderNumber, value_currency: "GBP" }));
    // No consent given, so no subscription was created.
    expect(fakes.state.subscriptions.some((s) => s.email === email)).toBe(false);
  });

  it("applies an email opt-out made in Salesforce to PostgreSQL first, then Klaviyo, without echoing it back", async () => {
    const ref = await refFor(gateEmail);
    const contact = fakes.state.contacts.get(ref)!;
    const patchesBefore = fakes.state.calls.filter((c) => c.startsWith("PATCH")).length;

    const records = salesforceToInbound(contactChangeEvent(contact.Id, { HasOptedOutOfEmail: true }), process.env.SALESFORCE_INTEGRATION_USER_ID);
    expect(records).toHaveLength(1);
    for (const r of records) await bus.put(r);
    await until(() => fakes.state.subscriptions.some((s) => s.email === gateEmail && s.consent === "UNSUBSCRIBED"), "Klaviyo unsubscribe");

    expect(await consent(ref, "email")).toEqual({ granted: false, source: "salesforce" });
    // The Klaviyo call happens inside the consumer, which records its result
    // only when it returns, so wait for that too.
    await until(() => results.some((r) => r.type === "customer.changed" && r.result.includes("salesforce:skipped-origin")), "customer.changed result");
    expect(results).toContainEqual({ type: "customer.changed", result: expect.stringContaining("salesforce:skipped-origin") });
    expect(fakes.state.calls.filter((c) => c.startsWith("PATCH")).length).toBe(patchesBefore);
  });

  it("drops Salesforce changes made by the Konnex integration user (our own upserts coming back)", () => {
    const echo = contactChangeEvent("003FAKE", { HasOptedOutOfEmail: true }, `${process.env.SALESFORCE_INTEGRATION_USER_ID}AAA`);
    expect(salesforceToInbound(echo, process.env.SALESFORCE_INTEGRATION_USER_ID)).toEqual([]);
  });

  it("keeps a copy of Salesforce cases and counts open ones on the customer", async () => {
    const ref = await refFor(gateEmail);
    const contactId = fakes.state.contacts.get(ref)!.Id;
    const caseId = "500FAKECASE0001";
    const created = salesforceToInbound({
      id: `case-${stamp}`, "detail-type": "CaseChangeEvent", detail: { payload: {
        ChangeEventHeader: { entityName: "Case", changeType: "CREATE", recordIds: [caseId], commitUser: "005FAKEAGENT00A", commitTimestamp: Date.now() },
        ContactId: contactId, CaseNumber: "00001001", Subject: "Zip broke on first trip", Status: "New", IsClosed: false,
      } },
    }, process.env.SALESFORCE_INTEGRATION_USER_ID);
    for (const r of created) await bus.put(r);
    await until(async () => (await dataCommands.customerSnapshot(ref))!.openCases === 1, "open case");

    const closed = salesforceToInbound({
      id: `case-close-${stamp}`, "detail-type": "CaseChangeEvent", detail: { payload: {
        ChangeEventHeader: { entityName: "Case", changeType: "UPDATE", changedFields: ["Status", "IsClosed"], recordIds: [caseId], commitUser: "005FAKEAGENT00A" },
        Status: "Closed", IsClosed: true,
      } },
    });
    for (const r of closed) await bus.put(r);
    await until(async () => (await dataCommands.customerSnapshot(ref))!.openCases === 0, "case closed");
    const row = await query<{ subject: string; status: string }>(`SELECT subject, status FROM crm_case WHERE salesforce_id = $1`, [caseId]);
    expect(row[0]).toEqual({ subject: "Zip broke on first trip", status: "Closed" });
  });

  it("records a Klaviyo unsubscribe from its webhook, and updates Salesforce", async () => {
    const email = `kl.${stamp}@example.com`;
    await checkout(email, { marketingEmail: true });
    const ref = await refFor(email);
    await until(() => fakes.state.contacts.has(ref), "contact");
    expect((await call("POST", "/webhooks/klaviyo", { email }, { headers: { "x-konnex-webhook-secret": "wrong" } })).status).toBe(403);
    const ok = await call("POST", "/webhooks/klaviyo", { email, external_id: ref, event: "Unsubscribed from Email Marketing" },
      { headers: { "x-konnex-webhook-secret": "kl-secret" } });
    expect(ok.body).toEqual({ received: true, result: "queued" });
    await until(() => fakes.state.contacts.get(ref)!.HasOptedOutOfEmail === true, "Salesforce opt-out");
    expect(await consent(ref, "email")).toEqual({ granted: false, source: "klaviyo_unsubscribe" });
  });

  it("records a STOP reply to Twilio, signed, as an SMS opt-out", async () => {
    const email = `sms.${stamp}@example.com`;
    const phone = `+447700${String(stamp).slice(-6)}`;
    await checkout(email, { phone: `07700${String(stamp).slice(-6)}`, marketingSms: true });
    const ref = await refFor(email);
    await until(() => fakes.state.contacts.get(ref)?.Konnex_SMS_Opt_In__c === true, "SMS opt-in in Salesforce");

    Object.assign(process.env, { TWILIO_AUTH_TOKEN: "tw-token", TWILIO_WEBHOOK_URL: "https://api.konnex.example/webhooks/twilio" });
    const form = new URLSearchParams({ MessageSid: `SM${stamp}`, From: phone, To: "+447700900000", Body: "Stop", OptOutType: "STOP" });
    const sign = (p: URLSearchParams) => {
      let data = process.env.TWILIO_WEBHOOK_URL!;
      for (const k of [...p.keys()].sort()) data += k + p.get(k);
      return createHmac("sha1", "tw-token").update(data).digest("base64");
    };
    expect((await call("POST", "/webhooks/twilio", form.toString(), { headers: { "x-twilio-signature": "bad" } })).status).toBe(403);
    const ok = await call("POST", "/webhooks/twilio", form.toString(), { headers: { "x-twilio-signature": sign(form) } });
    expect(ok.status).toBe(204);
    await until(async () => (await consent(ref, "sms"))?.granted === false, "SMS consent withdrawn");
    expect(await consent(ref, "sms")).toEqual({ granted: false, source: "twilio_stop" });
    await until(() => fakes.state.contacts.get(ref)!.Konnex_SMS_Opt_In__c === false, "Salesforce SMS opt-out");
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_WEBHOOK_URL;
  });

  it("logs a vendor outage to integration_issue, retries, and closes the issue once synced", async () => {
    const email = `outage.${stamp}@example.com`;
    fakes.state.failNext.salesforce = 1;
    await checkout(email);
    const ref = await refFor(email);
    await until(() => failures.some((f) => f.startsWith("customer.created")), "a failed sync");
    const open = await query(`SELECT 1 FROM integration_issue WHERE system = 'salesforce' AND entity_id = $1 AND problem = 'sync_failed' AND resolved_at IS NULL`, [ref]);
    expect(open.length).toBe(1);
    // The stream would redeliver; here we hand the same event over again.
    const retry: EventRecord = { id: "retry", direction: "out", type: "customer.created", aggregate: `customer#${ref}`, payload: { customer_ref: ref }, createdAt: new Date().toISOString() };
    expect(await handleOutbound(retry, dataCommands)).toEqual(["salesforce:created", "klaviyo:updated"]);
    const still = await query(`SELECT 1 FROM integration_issue WHERE entity_id = $1 AND resolved_at IS NULL`, [ref]);
    expect(still.length).toBe(0);
  });

  it("never retries order.paid for a CRM outage, so the confirmation email goes once", async () => {
    const email = `oncemail.${stamp}@example.com`;
    const co = await checkout(email);
    const ref = await refFor(email);
    await until(() => fakes.state.contacts.has(ref), "contact");
    fakes.state.failNext.salesforce = 1;
    await call("POST", "/checkout/simulate", { orderNumber: co.orderNumber, orderToken: co.orderToken, card: "4242424242424242" });
    await until(() => results.some((r) => r.type === "order.paid" && r.result.includes("crm:deferred")), "deferred CRM sync");
    const paidRuns = results.filter((r) => r.type === "order.paid" && r.result.startsWith("email:"));
    expect(paidRuns.filter((r) => r.result.includes("crm:deferred"))).toHaveLength(1);
    expect(failures.some((f) => f.startsWith("order.paid"))).toBe(false);
    const issue = await query(`SELECT 1 FROM integration_issue WHERE system = 'salesforce' AND entity_id = $1 AND resolved_at IS NULL`, [ref]);
    expect(issue.length).toBe(1);
  });

  it("welcome offer: email code goes to Klaviyo's flow; an unused SMS code gets one day-5 reminder", async () => {
    // Email: the pop-up in stub mode, then the double opt-in confirmation.
    const email = `welcome.${stamp}@example.com`;
    const start = await call("POST", "/signup", { channel: "email", email, source: "welcome_popup" });
    const ref = (start.body as { ref: string }).ref;
    const confirmed = await call("POST", "/signup/confirm", { ref });
    const code = (confirmed.body as { code: string }).code;
    expect(code).toMatch(/^KONNEX10-/);
    await until(() => fakes.state.klaviyoEvents.some((e) => e.unique_id === `welcome-${ref}`), "welcome event");
    const ev = fakes.state.klaviyoEvents.find((e) => e.unique_id === `welcome-${ref}`) as { properties: Record<string, unknown> };
    expect(ev.properties).toMatchObject({ code, percent_off: 10 });

    // SMS: stub Verify, then pretend five days pass.
    const phone = `07700${String(stamp + 1).slice(-6)}`;
    const s = (await call("POST", "/signup", { channel: "sms", phone, source: "welcome_popup", smsConsent: true })).body as { ref: string; demoOtp: string };
    expect((await call("POST", "/signup/verify", { ref: s.ref, otp: s.demoOtp })).body).toMatchObject({ status: "active" });
    await query(`UPDATE signup SET confirmed_at = now() - interval '6 days' WHERE signup_ref = $1`, [s.ref]);
    Object.assign(process.env, { TWILIO_ACCOUNT_SID: "ACfake", TWILIO_AUTH_TOKEN: "tw-token", TWILIO_VERIFY_SERVICE_SID: "VAfake", TWILIO_FROM: "+447700900000" });
    expect(await queueWelcomeReminders({ quietHours: false })).toBeGreaterThanOrEqual(1);
    await relayOutbox(200);
    await until(() => fakes.state.sms.some((m) => m.to === `+44${phone.slice(1)}`), "reminder SMS");
    expect(fakes.state.sms.find((m) => m.to === `+44${phone.slice(1)}`)!.body).toMatch(/KONNEX10-.* days left/);
    expect(await queueWelcomeReminders({ quietHours: false })).toBe(0); // once only
    for (const k of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID", "TWILIO_FROM"]) delete process.env[k];
  });

  it("reconcile flags a Contact deleted by hand; backfill loads the most valuable customers, capped", async () => {
    const ref = await refFor(`paid.${stamp}@example.com`);
    fakes.state.contacts.delete(ref);
    const summary = await runReconcile(dataCommands);
    expect(summary.salesforce).toMatchObject({ issues: expect.any(Number) });
    const issue = await query(`SELECT 1 FROM integration_issue WHERE system = 'salesforce' AND entity_id = $1 AND problem = 'missing_remote' AND resolved_at IS NULL`, [ref]);
    expect(issue.length).toBe(1);

    const before = fakes.state.contacts.size;
    expect(await runBackfill(dataCommands, "salesforce", 5)).toEqual({ system: "salesforce", sent: 5, failed: 0 });
    expect(fakes.state.contacts.size).toBe(before + 5);
    const top = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM external_ref x JOIN customer_metrics m ON m.customer_id = x.customer_id WHERE x.system = 'salesforce'
         AND m.total_spend_pence >= (SELECT percentile_disc(0.99) WITHIN GROUP (ORDER BY total_spend_pence) FROM customer_metrics)`);
    expect(top[0].n).toBeGreaterThanOrEqual(5);
  });

  it("runs a reconcile asked for in the admin console and records the run", async () => {
    delete process.env.RECONCILE_FUNCTION;
    const e: EventRecord = {
      id: "run-1", direction: "out", type: "integration.run_requested", aggregate: "integration#reconcile",
      payload: { kind: "reconcile", requestedBy: "ops@example.com" }, createdAt: new Date().toISOString(),
    };
    expect(await handleOutbound(e, dataCommands)).toEqual(["reconcile:ran"]);
    const [run] = await query<{ kind: string; trigger: string; requested_by: string; ok: boolean; result: Record<string, unknown> }>(
      `SELECT kind, trigger, requested_by, ok, result FROM integration_run ORDER BY id DESC LIMIT 1`);
    expect(run).toMatchObject({ kind: "reconcile", trigger: "admin", requested_by: "ops@example.com", ok: true });
    expect(run.result.salesforce).toMatchObject({ checked: expect.any(Number) });
  });

  it("carries a GDPR erasure through to both vendors", async () => {
    const ref = await refFor(gateEmail);
    await query(`UPDATE customer SET deleted_at = now() WHERE customer_ref::text = $1`, [ref]);
    await query(`INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
                 VALUES ('customer', $1, 'customer.changed', jsonb_build_object('customer_ref', $1::text, 'reason', 'erasure', 'origin', 'konnex'))`, [ref]);
    await relayOutbox();
    await until(() => !fakes.state.contacts.has(ref), "Contact deleted");
    // Salesforce and Klaviyo are called one after the other: wait for both.
    await until(() => fakes.state.deletions.includes(`klaviyo:${gateEmail}`), "Klaviyo profile deleted");
    expect(fakes.state.deletions).toContain(`klaviyo:${gateEmail}`);
    // Each link is removed just after its vendor call returns.
    await until(async () => (await query(`SELECT 1 FROM external_ref x JOIN customer c ON c.id = x.customer_id WHERE c.customer_ref::text = $1`, [ref])).length === 0, "links removed");
  });
});
