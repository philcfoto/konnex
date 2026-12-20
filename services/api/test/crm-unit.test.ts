import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CustomerSnapshot, ReconcileRow } from "../src/domain/crm";
import { salesforceToInbound } from "../src/domain/crm-inbound";
import { compare } from "../src/domain/reconcile";
import { twilioSignatureValid } from "../src/integrations/messaging";
import { contactFields } from "../src/integrations/salesforce";
import { profileAttributes } from "../src/integrations/klaviyo";

const snap: CustomerSnapshot = {
  customerRef: "7f1c1d64-5d7e-4d9b-9a39-2f0d5c1b0a11", email: "amy@example.com", firstName: "Amy", lastName: "Fell", phone: "+447700900123",
  source: "checkout", createdAt: "2026-12-01T10:00:00.000Z", deleted: false, consent: { email: true, sms: false },
  metrics: { orderCount: 3, totalSpendPence: 23450, lastOrderAt: "2026-12-10T09:30:00.000Z", rfmSegment: "loyal", preferredCategory: "Tents" },
  openCases: 1, externalIds: {},
};

describe("vendor field mapping", () => {
  it("keys the Salesforce Contact and the Klaviyo profile on the same customer_ref", () => {
    const c = contactFields(snap);
    const p = profileAttributes(snap);
    expect(c.Konnex_Customer_Id__c).toBe(snap.customerRef);
    expect(p.external_id).toBe(snap.customerRef);
    expect(c).toMatchObject({ HasOptedOutOfEmail: false, Konnex_SMS_Opt_In__c: false, Konnex_Lifetime_Value__c: 234.5, Konnex_Last_Order_Date__c: "2026-12-10" });
    expect(p.properties).toMatchObject({ lifetime_value_gbp: 234.5, rfm_segment: "loyal", open_cases: 1 });
  });
});

describe("Salesforce change events", () => {
  const header = (h: Record<string, unknown>) => ({ entityName: "Contact", changeType: "UPDATE", recordIds: ["003AAAAAAAAAAAAAAA"], commitUser: "005AGENT0000001", ...h });

  it("reads Event Relay (detail.payload) and AppFlow (detail) shapes alike", () => {
    const relay = salesforceToInbound({ id: "e1", detail: { payload: { ChangeEventHeader: header({ changedFields: ["HasOptedOutOfEmail"] }), HasOptedOutOfEmail: true } } });
    const appflow = salesforceToInbound({ id: "e2", detail: { ChangeEventHeader: header({ changedFields: ["HasOptedOutOfEmail"] }), HasOptedOutOfEmail: true } });
    expect(relay[0].payload).toMatchObject({ consent: { email: false } });
    expect(appflow[0].payload).toMatchObject({ consent: { email: false } });
  });

  it("ignores changes to fields Konnex doesn't own a copy of", () => {
    expect(salesforceToInbound({ detail: { payload: { ChangeEventHeader: header({ changedFields: ["Title"] }), Title: "Ranger" } } })).toEqual([]);
  });

  it("drops the integration user's own changes, matching 15- and 18-character ids", () => {
    const ev = { detail: { payload: { ChangeEventHeader: header({ changedFields: ["HasOptedOutOfEmail"], commitUser: "005INTEGRATION1AAA" }), HasOptedOutOfEmail: true } } };
    expect(salesforceToInbound(ev, "005INTEGRATION1")).toEqual([]);
    expect(salesforceToInbound(ev, "005SOMEONEELSE1")).toHaveLength(1);
  });

  it("gives each change a stable id, so a redelivered event is a duplicate", () => {
    const ev = { id: "bridge-1", detail: { id: "relay-1", payload: { ChangeEventHeader: header({ changedFields: ["Konnex_SMS_Opt_In__c"] }), Konnex_SMS_Opt_In__c: false } } };
    expect(salesforceToInbound(ev)[0].id).toBe(salesforceToInbound(ev)[0].id);
  });
});

describe("Twilio webhook signature", () => {
  const url = "https://api.konnex.example/webhooks/twilio";
  const params = new URLSearchParams({ To: "+447700900000", From: "+447700900123", Body: "STOP", MessageSid: "SM1" });
  const sign = (token: string) => {
    let data = url;
    for (const k of [...params.keys()].sort()) data += k + params.get(k);
    return createHmac("sha1", token).update(data).digest("base64");
  };
  it("accepts Twilio's signature and rejects anything else", () => {
    expect(twilioSignatureValid(sign("tok"), url, params, "tok")).toBe(true);
    expect(twilioSignatureValid(sign("other"), url, params, "tok")).toBe(false);
    expect(twilioSignatureValid(sign("tok"), `${url}?x=1`, params, "tok")).toBe(false);
    expect(twilioSignatureValid(undefined, url, params, "tok")).toBe(false);
  });
});

describe("reconcile comparison", () => {
  const row = (ref: string, extra: Partial<ReconcileRow> = {}): ReconcileRow => ({ customerRef: ref, email: `${ref.slice(0, 4)}@example.com`, deleted: false, recent: false, externalIds: {}, ...extra });
  const A = "aaaaaaaa-0000-0000-0000-000000000001", B = "bbbbbbbb-0000-0000-0000-000000000002", C = "cccccccc-0000-0000-0000-000000000003";

  it("flags missing, mismatched and erased records, and re-links ids", () => {
    const local = [
      row(A, { externalIds: { salesforce: "003OLD" } }), // linked, remote id changed (merge)
      row(B, { externalIds: { salesforce: "003B" } }), // linked but gone remotely
      row(C, { deleted: true }), // erased here, still remote
    ];
    const remote = [
      { id: "003NEW", customerRef: A, email: "AAAA@example.com" },
      { id: "003C", customerRef: C, email: null },
      { id: "003X", customerRef: "not-a-konnex-id", email: null },
    ];
    const { issues, relink } = compare("salesforce", local, remote);
    expect(relink).toEqual([{ customerRef: A, system: "salesforce", externalId: "003NEW" }]);
    expect(issues.map((i) => `${i.entityId}:${i.problem}`).sort()).toEqual([`${B}:missing_remote`, `${C}:missing_local`, "not-a-konnex-id:missing_local"].sort());
  });

  it("expects recent unlinked customers to have synced", () => {
    expect(compare("klaviyo", [row(A, { recent: true })], []).issues).toHaveLength(1);
    expect(compare("klaviyo", [row(A)], []).issues).toHaveLength(0);
  });
});
