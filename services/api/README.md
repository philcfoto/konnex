# Konnex API

The phase 3 API: catalogue, search, basket, checkout, Stripe payments,
sign-ups, accounts and order emails. Design: [ADR 0009](../../docs/adr/0009-api-two-zones-and-event-table.md).
Phase 4 adds the CRM and marketing sync: Salesforce, Klaviyo and Twilio
([ADR 0010](../../docs/adr/0010-crm-and-marketing-sync.md), [setup](../../docs/phase-4-setup.md)).

## Run it locally

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/konnex scripts/db-reset.sh
cp services/api/.env.example services/api/.env.local   # only DATABASE_URL is required
npm ci
npm run migrate -w services/api   # applies new migrations, creates the konnex_api role
npm run dev                       # API on :4000, then the storefront on :3000
```

`npm run api` starts the API on its own. Locally every route runs in one
Node process: the edge routes call the data commands directly instead of
invoking a Lambda, and an in-process event bus stands in for the DynamoDB
event table (see `GET /_local/events`). Every integration is a labelled
stub until its key is in `.env.local`.

`npm run dev:fakes -w services/api` does the same with stand-in Salesforce,
Klaviyo and Twilio servers on :4100. The real clients talk to them over
HTTP, and `GET /_local/vendors` shows what each holds. The local-only
routes `/_local/reconcile`, `/_local/backfill/{system}`,
`/_local/welcome-reminders`, `/_local/salesforce-event` and
`/_local/salesforce/contact/{customerRef}` stand in for the schedules and
for Salesforce Event Relay.

For real Stripe test payments, set the test keys and forward webhooks:

```bash
stripe listen --forward-to localhost:4000/webhooks/stripe
```

## Layout

| Folder | Contents |
| --- | --- |
| `src/routes` | `data.ts` (VPC routes), `edge.ts` (internet-facing routes), `manifest.json` (the route table CDK wires into API Gateway) |
| `src/domain` | Business logic over PostgreSQL: listings (`listing.ts`), stock, search, basket, discount codes, orders, sign-ups, accounts, inbound and outbound events; `crm.ts` (snapshots, external ids, consent), `crm-sync.ts` (the sync worker), `crm-inbound.ts` (Salesforce CDC, unsubscribes), `reconcile.ts` |
| `src/integrations` | Stripe (test mode only), Klaviyo (forms and server-side sync), Twilio, Salesforce, SES order email |
| `src/platform` | Router, database pool (IAM auth in AWS), outbox relay, event bus, `DataPort`, API Gateway and stream adapters, SSM secrets |
| `src/handlers` | Lambda entry points: `data-api`, `data-worker`, `edge-api`, `notify`, `crm-inbound`, `reconcile`, `migrate`, `migrate-trigger` |
| `src/local` | Local server, migration runner, fake vendor servers, `crm-gate.ts` (phase 4 gate against the real vendors) |

## Routes

| Route | Zone | Notes |
| --- | --- | --- |
| `GET /health`, `/stock/{slug}` | data | Public reads |
| `GET /catalogue/nav`, `/catalogue/popular`, `/products`, `/products/{slug}` | data | Public catalogue: menus, one filtered page of 48 with counts, one product |
| `GET /catalogue`, `/search` | data | Older whole-catalogue reads, kept only while a storefront from before ADR 0013 may be live. They outgrow Lambda's 6 MB response at about 4,500 products |
| `GET /basket`, `POST /basket/lines` | data | Basket id in `x-basket-ref` |
| `POST /discount/check`, `/events` | data | Code check; first-party analytics events |
| `GET /orders/{number}` | data | Needs `x-order-token` |
| `GET /account` | data | Cognito JWT (dev token locally) |
| `GET /health/integrations` | edge | Which integrations are live or stubbed |
| `POST /checkout`, `/checkout/confirm`, `/checkout/simulate` | edge | Creates the order and PaymentIntent; confirms by PaymentIntent lookup; simulator only without Stripe keys |
| `POST /webhooks/stripe` | edge | Signature checked, then an inbound event marks the order paid |
| `POST /signup`, `/signup/verify`, `/signup/confirm` | edge | Welcome offer by email (Klaviyo) or SMS (Twilio Verify) |
| `POST /webhooks/klaviyo` | edge | Klaviyo flow webhook on unsubscribe (shared secret), then email consent withdrawn |
| `POST /webhooks/twilio` | edge | Inbound SMS (`X-Twilio-Signature` checked); STOP withdraws SMS consent |

Salesforce changes arrive without a route: Event Relay puts them on an
EventBridge partner bus, and a rule invokes `crm-inbound`.

## Secrets in AWS

Each stage reads SecureString parameters under `/konnex/<stage>/` at cold
start, with the same names as `.env.example`: `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `KLAVIYO_*`, `TWILIO_*`, `SALESFORCE_*` and
`REVALIDATE_SECRET`.
A missing parameter leaves that integration as a stub. See
[docs/phase-3-setup.md](../../docs/phase-3-setup.md).

## Tests

`npm test -w services/api` runs unit tests (router, adapters, event bus,
dev tokens, email). With `DATABASE_URL` set it also runs the integration
flow: checkout, a signed Stripe webhook through the inbound path, token-gated
order views, account linking, sign-ups, migrations and the seed loader, and
the phase 4 sync against the fake vendor servers (`test/crm.test.ts`, gate
first). CI runs both, then a full checkout through the storefront against
the local API with fake vendors, and checks the new customer reached
Salesforce and Klaviyo with one id.
