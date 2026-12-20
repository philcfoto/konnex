# 0010: CRM and marketing sync: one customer id, thin events, CDC back through EventBridge

**Context.** Phase 4 brings in three vendors. Klaviyo sends marketing email
and runs the welcome flow, Twilio sends SMS, and Salesforce Developer
Edition is the CRM for sales and service. ADR 0006 keeps PostgreSQL as the
hub that owns `customer_ref`, with one system of record per domain:
Salesforce owns cases, Klaviyo owns email engagement, PostgreSQL owns
identity, consent and orders. The data functions have no internet route
(ADR 0005, 0009). Salesforce Developer Edition has about 5 MB of data
storage and 15,000 API calls a day, and the Klaviyo free plan counts active
profiles. The phase gate: a new customer reaches Salesforce and Klaviyo with
the same customer id.

**Decision.**

| Flow | Path |
| --- | --- |
| Konnex to vendors | Business transaction writes `customer.created`, `customer.changed` or `order.paid` to the outbox, then the event table and stream, then **Notify** (no VPC). Notify reads a **snapshot** of the customer through the DataPort (Lambda invoke of the data worker), upserts the Salesforce Contact on External ID `Konnex_Customer_Id__c` and the Klaviyo profile on `external_id`, both equal to `customer_ref`, then writes their record ids to `external_ref`. |
| Salesforce to Konnex | Change Data Capture on Contact and Case, then **Salesforce Event Relay**, then an EventBridge partner event bus, then a rule, then **CrmInbound** (no VPC). It writes inbound records to the event table. The data worker applies them to PostgreSQL first (consent, `crm_case`), and that writes `customer.changed` with `origin = salesforce`. |
| Klaviyo to Konnex | A flow on "Unsubscribed from Email Marketing" has a webhook action that calls `POST /webhooks/klaviyo` with a shared secret. That becomes an inbound event, then consent, then `customer.changed` with `origin = klaviyo`. |
| Twilio to Konnex | An inbound STOP calls `POST /webhooks/twilio`, checked with the `X-Twilio-Signature` HMAC. Consent is applied the same way, with `origin = twilio`. |
| Welcome offer | Email: the code is issued on double opt-in, and Notify sends the `Konnex Welcome Code Issued` metric, which triggers Klaviyo's 3-email flow. That flow exits on `Placed Order`, which Notify sends on `order.paid`. SMS: the code is texted at verify time. An hourly worker schedule queues one reminder on day 5 if the code is unused, only between 09:00 and 20:00 UK time. |
| Drift | A nightly **Reconcile** function compares linked and recent customers with each vendor. It logs `missing_remote`, `missing_local` and `field_mismatch` to `integration_issue` and re-links changed ids. Backfill (top customers by spend, capped) runs on demand. |

- **Thin events, fresh snapshots.** An event carries the `customer_ref`, why
  it changed, and where the change came from. The worker always sends the
  current state. A retried, duplicated or out-of-order event therefore
  writes correct data, and the upserts make it idempotent.
- **No echo loops.** Every change carries `origin`. The sync never writes a
  change back to the system it came from. CrmInbound also drops CDC events
  committed by the Konnex integration user, because those are our own
  upserts coming back.
- **Consent lands in PostgreSQL first.** The website, Salesforce and
  Klaviyo then all read the same answer. Consent is a history table, so
  every withdrawal has a source (`salesforce`, `klaviyo_unsubscribe`,
  `twilio_stop`) for PECR and UK GDPR.
- **Salesforce auth** uses an External Client App with the OAuth 2.0 client
  credentials flow, running as a dedicated integration user with the
  `Konnex_Integration` permission set. No password or refresh token is
  stored. Writes use sObject Collections upsert (200 Contacts a call), so a
  full backfill of 2,500 is 13 calls.
- **Only summary fields** go to Salesforce: lifetime value, order count,
  last order date, RFM segment and preferred category. Order lines stay in
  PostgreSQL because of Developer Edition storage. Backfill defaults to the
  1,000 most valuable customers for Salesforce, and 200 customers with
  email consent for Klaviyo.
- **Why Event Relay, not a webhook.** Salesforce pushes CDC into AWS
  natively. There is no public endpoint to secure, no Apex callout code,
  and EventBridge retries with a dead-letter queue. Event Relay is
  available in Developer Edition.

**Consequences.** Two more functions outside the VPC (CrmInbound,
Reconcile) and two schedules. All of it is pay per use, and EventBridge
partner events are free to receive. Notify now invokes the data worker, so
the worker is reachable from three functions instead of one. IAM still
limits the worker to the edge functions. A vendor outage leaves an open
`sync_failed` issue, and the stream retries the event (then dead-letters
it, with an alarm). The other vendor's write repeats harmlessly. CDC
UPDATE events carry only changed fields, so the Contact id is mapped back
through `external_ref`, and a Contact created by hand in Salesforce is not
linked until it has a Konnex id. Every vendor can be faked: `npm run
dev:fakes` and the API tests run real HTTP clients against stand-in
servers. `npm run gate:crm` checks the gate against the real vendors.
