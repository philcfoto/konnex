import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// Stand-ins for Salesforce, Klaviyo and Twilio that speak just enough of
// their real HTTP APIs for the Konnex clients: the same requests go over
// the wire, so tests and local demos exercise the real client code. Used by
// the API tests and, with KONNEX_FAKE_VENDORS=1, by the local server.
// Not a contract test: docs/phase-4-setup.md covers checking the real APIs.

type Contact = Record<string, unknown> & { Id: string; Konnex_Customer_Id__c: string };
type Profile = { id: string; attributes: Record<string, unknown> };

export type FakeVendorState = {
  contacts: Map<string, Contact>;
  profiles: Map<string, Profile>;
  klaviyoEvents: Record<string, unknown>[];
  subscriptions: { email: string; consent: string; list: string | null }[];
  deletions: string[];
  sms: { to: string; body: string; sid: string }[];
  calls: string[];
  /** Fail the next N calls to a system with a 503. */
  failNext: { salesforce: number; klaviyo: number; twilio: number };
};

const sfId = (prefix: string) => prefix + randomBytes(9).toString("hex").toUpperCase().slice(0, 15);

export async function startFakeVendors(port = 0): Promise<{ url: string; state: FakeVendorState; server: Server; env: Record<string, string>; close: () => Promise<void> }> {
  const state: FakeVendorState = {
    contacts: new Map(), profiles: new Map(), klaviyoEvents: [], subscriptions: [], deletions: [], sms: [], calls: [],
    failNext: { salesforce: 0, klaviyo: 0, twilio: 0 },
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const raw = await read(req);
    const path = url.pathname;
    state.calls.push(`${req.method} ${path}`);
    const system = path.startsWith("/services/") ? "salesforce" : path.startsWith("/2010-04-01/") ? "twilio" : "klaviyo";
    if (state.failNext[system] > 0) {
      state.failNext[system]--;
      return send(res, 503, { message: "fake outage" });
    }
    try {
      // ---------- Salesforce ----------
      if (path === "/services/oauth2/token") {
        const form = new URLSearchParams(raw);
        if (form.get("grant_type") !== "client_credentials") return send(res, 400, { error: "unsupported_grant_type" });
        return send(res, 200, { access_token: `fake-${randomBytes(8).toString("hex")}`, instance_url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token_type: "Bearer" });
      }
      if (path.startsWith("/services/data/") && !req.headers.authorization?.startsWith("Bearer fake-")) return send(res, 401, [{ errorCode: "INVALID_SESSION_ID" }]);
      let m = path.match(/^\/services\/data\/v[\d.]+\/composite\/sobjects\/Contact\/Konnex_Customer_Id__c$/);
      if (m && req.method === "PATCH") {
        const body = JSON.parse(raw) as { records: (Record<string, unknown> & { attributes: unknown })[] };
        const out = body.records.map((record) => {
          const rec: Record<string, unknown> = { ...record };
          delete rec.attributes;
          const ref = String(rec.Konnex_Customer_Id__c ?? "");
          if (!ref) return { success: false, errors: [{ statusCode: "REQUIRED_FIELD_MISSING", message: "External ID missing" }] };
          if (!rec.LastName) return { success: false, errors: [{ statusCode: "REQUIRED_FIELD_MISSING", message: "LastName" }] };
          const existing = state.contacts.get(ref);
          const c = { ...(existing ?? { Id: sfId("003") }), ...rec } as Contact;
          state.contacts.set(ref, c);
          return { id: c.Id, success: true, created: !existing, errors: [] };
        });
        return send(res, 200, out);
      }
      m = path.match(/^\/services\/data\/v[\d.]+\/sobjects\/Contact\/Konnex_Customer_Id__c\/(.+)$/);
      if (m) {
        const ref = decodeURIComponent(m[1]);
        const c = state.contacts.get(ref);
        if (req.method === "DELETE") {
          if (!c) return send(res, 404, [{ errorCode: "NOT_FOUND" }]);
          state.contacts.delete(ref);
          state.deletions.push(`salesforce:${ref}`);
          return send(res, 204);
        }
        return c ? send(res, 200, c) : send(res, 404, [{ errorCode: "NOT_FOUND" }]);
      }
      if (/^\/services\/data\/v[\d.]+\/query$/.test(path)) {
        return send(res, 200, { totalSize: state.contacts.size, done: true, records: [...state.contacts.values()] });
      }

      // ---------- Klaviyo ----------
      if (path === "/client/subscriptions" && req.method === "POST") return send(res, 202);
      if (path.startsWith("/api/") && !String(req.headers.authorization ?? "").startsWith("Klaviyo-API-Key ")) return send(res, 401, { errors: [{ code: "not_authenticated" }] });
      if (path.startsWith("/api/") && !req.headers.revision) return send(res, 400, { errors: [{ code: "missing_revision" }] });
      if (path === "/api/profile-import" && req.method === "POST") {
        const a = (JSON.parse(raw) as { data: { attributes: Record<string, unknown> } }).data.attributes;
        const found = [...state.profiles.values()].find((p) => (a.external_id && p.attributes.external_id === a.external_id) || p.attributes.email === a.email);
        const p: Profile = found ?? { id: `01FAKE${randomBytes(10).toString("hex").toUpperCase()}`, attributes: {} };
        p.attributes = { ...p.attributes, ...a };
        state.profiles.set(p.id, p);
        return send(res, found ? 200 : 201, { data: { type: "profile", id: p.id, attributes: p.attributes } });
      }
      if (path === "/api/profiles" && req.method === "GET") {
        const filter = url.searchParams.get("filter");
        const want = filter?.match(/equals\(external_id,"([^"]+)"\)/)?.[1];
        const data = [...state.profiles.values()].filter((p) => !want || p.attributes.external_id === want)
          .map((p) => ({ type: "profile", id: p.id, attributes: p.attributes }));
        return send(res, 200, { data, links: { next: null } });
      }
      if (path === "/api/events" && req.method === "POST") {
        const a = (JSON.parse(raw) as { data: { attributes: Record<string, unknown> } }).data.attributes;
        if (!state.klaviyoEvents.some((e) => e.unique_id === a.unique_id)) state.klaviyoEvents.push(a);
        return send(res, 202);
      }
      m = path.match(/^\/api\/profile-subscription-bulk-(create|delete)-jobs$/);
      if (m && req.method === "POST") {
        const d = (JSON.parse(raw) as { data: { attributes: { profiles: { data: { attributes: { email: string; subscriptions: { email: { marketing: { consent: string } } } } }[] } }; relationships?: { list?: { data?: { id: string } } } } }).data;
        for (const p of d.attributes.profiles.data) {
          state.subscriptions.push({ email: p.attributes.email, consent: p.attributes.subscriptions.email.marketing.consent, list: d.relationships?.list?.data?.id ?? null });
        }
        return send(res, 202);
      }
      if (path === "/api/data-privacy-deletion-jobs" && req.method === "POST") {
        const email = (JSON.parse(raw) as { data: { attributes: { profile: { data: { attributes: { email: string } } } } } }).data.attributes.profile.data.attributes.email;
        for (const [id, p] of state.profiles) if (p.attributes.email === email) state.profiles.delete(id);
        state.deletions.push(`klaviyo:${email}`);
        return send(res, 202);
      }

      // ---------- Twilio ----------
      m = path.match(/^\/2010-04-01\/Accounts\/([^/]+)\/Messages\.json$/);
      if (m && req.method === "POST") {
        const form = new URLSearchParams(raw);
        const sid = `SM${randomBytes(16).toString("hex")}`;
        state.sms.push({ to: form.get("To") ?? "", body: form.get("Body") ?? "", sid });
        return send(res, 201, { sid, status: "queued" });
      }
      return send(res, 404, { message: `fake vendors: no route for ${req.method} ${path}` });
    } catch (e) {
      return send(res, 400, { message: String(e) });
    }
  });

  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    state,
    server,
    // What to put in the environment so the real clients talk to the fake.
    env: {
      SALESFORCE_LOGIN_URL: url,
      SALESFORCE_CLIENT_ID: "fake-client",
      SALESFORCE_CLIENT_SECRET: "fake-secret",
      SALESFORCE_INTEGRATION_USER_ID: "005FAKEINTEGRAT",
      KLAVIYO_API_URL: url,
      KLAVIYO_PRIVATE_KEY: "pk_fake",
      KLAVIYO_CUSTOMERS_LIST_ID: "FakeList",
      TWILIO_API_URL: url,
    },
    close: () => new Promise((r) => server.close(() => r())),
  };
}

/** A Change Data Capture event as Salesforce Event Relay delivers it to EventBridge. */
export function contactChangeEvent(contactId: string, fields: Record<string, unknown>, commitUser = "005FAKEAGENT00A") {
  return {
    version: "0",
    id: randomBytes(16).toString("hex"),
    "detail-type": "ContactChangeEvent",
    source: "aws.partner/salesforce.com/00DFAKEORG/0YLFAKERELAY",
    time: new Date().toISOString(),
    detail: {
      id: randomBytes(8).toString("hex"),
      payload: {
        ChangeEventHeader: {
          entityName: "Contact", changeType: "UPDATE", changedFields: ["LastModifiedDate", ...Object.keys(fields)],
          recordIds: [contactId], commitUser, commitTimestamp: Date.now(), transactionKey: randomBytes(8).toString("hex"), sequenceNumber: 1,
        },
        ...fields,
      },
    },
  };
}

async function read(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function send(res: ServerResponse, status: number, body?: unknown) {
  res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}
