import { createServer, type IncomingMessage } from "node:http";
import { dataCommands } from "../domain/commands";
import { queueWelcomeReminders } from "../domain/crm";
import { salesforceToInbound } from "../domain/crm-inbound";
import { applyInbound } from "../domain/inbound";
import { runBackfill, runReconcile } from "../domain/reconcile";
import { handleOutbound } from "../domain/notify";
import { verifyDevToken } from "../platform/dev-auth";
import { LocalEventBus, setEventBus } from "../platform/events";
import { json, router, type ApiRequest, type Route } from "../platform/http";
import { relayOutbox } from "../platform/outbox";
import { adminRoutes } from "../routes/admin";
import { dataRoutes } from "../routes/data";
import { edgeRoutes } from "../routes/edge";
import { contactChangeEvent, startFakeVendors } from "./fake-vendors";

/**
 * The whole API in one process, for local development and CI: the same
 * routes API Gateway sends to the data and edge functions, the data
 * commands as plain calls, and an in-process event bus standing in for the
 * DynamoDB event table and its streams. Needs only DATABASE_URL.
 */
const bus = new LocalEventBus();
setEventBus(bus);
bus.subscribe("notify", "out", async (e) => void (await handleOutbound(e, dataCommands)));

// KONNEX_FAKE_VENDORS=1: in-process stand-ins for Salesforce, Klaviyo and
// Twilio, so the phase 4 sync can be demonstrated with no vendor accounts.
const fakes = process.env.KONNEX_FAKE_VENDORS === "1" ? await startFakeVendors(Number(process.env.FAKE_VENDORS_PORT ?? 4100)) : null;
if (fakes) {
  Object.assign(process.env, fakes.env);
  console.log(`Fake Salesforce, Klaviyo and Twilio on ${fakes.url}`);
}
bus.subscribe("data-worker", "in", async (e) => void (await applyInbound(e)));

const localRoutes: Route[] = [
  // The architect view reads this to show the event table locally.
  { method: "GET", path: "/_local/events", handler: async () => json({ events: bus.log.slice(0, 40) }) },
  // Phase 4 stand-ins for the schedules and the Salesforce event relay.
  { method: "POST", path: "/_local/reconcile", handler: async () => json(await runReconcile(dataCommands)) },
  {
    method: "POST",
    path: "/_local/backfill/{system}",
    handler: async (req) => json(await runBackfill(dataCommands, req.params.system as "salesforce" | "klaviyo", Number(req.query.get("limit") ?? 50))),
  },
  { method: "POST", path: "/_local/welcome-reminders", handler: async () => json({ queued: await queueWelcomeReminders(), relayed: await relayOutbox() }) },
  {
    // An EventBridge event exactly as Salesforce Event Relay sends it.
    method: "POST",
    path: "/_local/salesforce-event",
    handler: async (req) => {
      const records = salesforceToInbound(JSON.parse(req.body ?? "{}"), process.env.SALESFORCE_INTEGRATION_USER_ID);
      for (const r of records) await bus.put(r);
      return json({ records: records.length });
    },
  },
  {
    // Fake vendors only: an agent edits a Contact in "Salesforce"; the
    // change comes back through the same path as real CDC.
    method: "POST",
    path: "/_local/salesforce/contact/{customerRef}",
    handler: async (req) => {
      const c = fakes?.state.contacts.get(req.params.customerRef);
      if (!c) return json({ error: "Start with KONNEX_FAKE_VENDORS=1 and sync this customer first" }, 404);
      const fields = JSON.parse(req.body ?? "{}") as Record<string, unknown>;
      Object.assign(c, fields);
      const records = salesforceToInbound(contactChangeEvent(c.Id, fields), process.env.SALESFORCE_INTEGRATION_USER_ID);
      for (const r of records) await bus.put(r);
      return json({ contact: c, records: records.length });
    },
  },
  {
    method: "GET",
    path: "/_local/vendors",
    handler: async () => json(fakes ? {
      salesforceContacts: [...fakes.state.contacts.values()].slice(-20),
      klaviyoProfiles: [...fakes.state.profiles.values()].slice(-20),
      klaviyoEvents: fakes.state.klaviyoEvents.slice(-20),
      subscriptions: fakes.state.subscriptions.slice(-20),
      sms: fakes.state.sms.slice(-20),
    } : { fakeVendors: false }),
  },
];
const route = router([...dataRoutes, ...edgeRoutes(dataCommands), ...adminRoutes, ...localRoutes]);

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return chunks.length ? Buffer.concat(chunks).toString("utf8") : null;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(",") : v;
  const bearer = headers.authorization?.replace(/^Bearer\s+/i, "");
  const apiReq: ApiRequest = {
    method: (req.method ?? "GET").toUpperCase(),
    path: url.pathname,
    params: {},
    query: url.searchParams,
    headers,
    body: await readBody(req),
    claims: verifyDevToken(bearer) as ApiRequest["claims"],
  };
  const out = await route(apiReq);
  const hasBody = out.body !== undefined && out.status !== 204;
  res.writeHead(out.status, { ...(hasBody ? { "content-type": "application/json" } : {}), ...out.headers });
  res.end(hasBody ? JSON.stringify(out.body) : undefined);
  console.log(`${apiReq.method} ${apiReq.path} ${out.status}`);
});

const port = Number(process.env.PORT ?? 4000);
server.listen(port, () => console.log(`Konnex API (local) on http://localhost:${port}`));

// Stand-in for the scheduled relay: anything a failed inline relay left behind.
setInterval(() => relayOutbox().catch((e) => console.error("relay failed", e)), 30_000).unref();
