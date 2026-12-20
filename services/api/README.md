# Konnex API

The phase 3 API: catalogue, search, basket, checkout, Stripe payments,
sign-ups, accounts and order emails. Design: [ADR 0009](../../docs/adr/0009-api-two-zones-and-event-table.md).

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

For real Stripe test payments, set the test keys and forward webhooks:

```bash
stripe listen --forward-to localhost:4000/webhooks/stripe
```

## Layout

| Folder | Contents |
| --- | --- |
| `src/routes` | `data.ts` (VPC routes), `edge.ts` (internet-facing routes), `manifest.json` (the route table CDK wires into API Gateway) |
| `src/domain` | Business logic over PostgreSQL: catalogue, search, basket, discount codes, orders, sign-ups, accounts, inbound and outbound events |
| `src/integrations` | Stripe (test mode only), Klaviyo, Twilio, SES order email |
| `src/platform` | Router, database pool (IAM auth in AWS), outbox relay, event bus, `DataPort`, API Gateway and stream adapters, SSM secrets |
| `src/handlers` | Lambda entry points: `data-api`, `data-worker`, `edge-api`, `notify`, `migrate`, `migrate-trigger` |
| `src/local` | Local server and migration runner |

## Routes

| Route | Zone | Notes |
| --- | --- | --- |
| `GET /health`, `/catalogue`, `/search`, `/stock/{slug}` | data | Public reads |
| `GET /basket`, `POST /basket/lines` | data | Basket id in `x-basket-ref` |
| `POST /discount/check`, `/events` | data | Code check; first-party analytics events |
| `GET /orders/{number}` | data | Needs `x-order-token` |
| `GET /account` | data | Cognito JWT (dev token locally) |
| `GET /health/integrations` | edge | Which integrations are live or stubbed |
| `POST /checkout`, `/checkout/confirm`, `/checkout/simulate` | edge | Creates the order and PaymentIntent; confirms by PaymentIntent lookup; simulator only without Stripe keys |
| `POST /webhooks/stripe` | edge | Signature checked, then an inbound event marks the order paid |
| `POST /signup`, `/signup/verify`, `/signup/confirm` | edge | Welcome offer by email (Klaviyo) or SMS (Twilio Verify) |

## Secrets in AWS

Each stage reads SecureString parameters under `/konnex/<stage>/` at cold
start, with the same names as `.env.example`: `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `KLAVIYO_*`, `TWILIO_*` and `REVALIDATE_SECRET`.
A missing parameter leaves that integration as a stub. See
[docs/phase-3-setup.md](../../docs/phase-3-setup.md).

## Tests

`npm test -w services/api` runs unit tests (router, adapters, event bus,
dev tokens, email). With `DATABASE_URL` set it also runs the integration
flow: checkout, a signed Stripe webhook through the inbound path, token-gated
order views, account linking, sign-ups, migrations and the seed loader. CI
runs both, then a full checkout through the storefront against the local API.
