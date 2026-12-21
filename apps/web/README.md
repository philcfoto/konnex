# Konnex storefront

Next.js 16 (App Router, Cache Components) over the Konnex API
([services/api](../../services/api/README.md)). The storefront has no
database connection of its own: its `/api/*` route handlers are a
backend-for-frontend that call the API and keep the basket, order and
sign-in cookies (httpOnly). Mobile first; the UX follows the prototype in the
blueprint site. Design decisions: [ADR 0008](../../docs/adr/0008-storefront-rendering-and-data-access.md)
(rendering) and [ADR 0009](../../docs/adr/0009-api-two-zones-and-event-table.md) (the API).

## Run it locally

```bash
# 1. Build the database (PostgreSQL 16, see docs/phase-1-database.md)
DATABASE_URL=postgres://postgres:postgres@localhost:5432/konnex scripts/db-reset.sh

# 2. Configure and start the API and the storefront
cp services/api/.env.example services/api/.env.local   # only DATABASE_URL is required
cp apps/web/.env.example apps/web/.env.local           # defaults work locally
npm ci
npm run migrate -w services/api
npm run dev                  # API on :4000, storefront on http://localhost:3000
```

`npm run build -w apps/web && npm run start -w apps/web` runs the
production build. The build reads the catalogue through the API to
prerender every product page, so the API (`npm run api`) must be up.

## What is in it

| Area | How |
| --- | --- |
| Catalogue | One cached query (`getCatalogue`, `'use cache'`, tag `catalogue`); home, 11 categories and 100 product pages prerendered |
| Variants | Colour and size pickers, per-colour art, live stock from `/api/stock/[slug]` |
| Search | PostgreSQL `tsvector` with prefix matching, `pg_trgm` "did you mean" (try `jakcet`) |
| Filters | Gender, size, colour, brand, price, stock, sale and sort, all in the URL |
| Basket | `basket` and `basket_line` rows via the API; id in an httpOnly cookie |
| Sign-in | Cognito hosted UI (code flow with PKCE) when `COGNITO_DOMAIN` is set, otherwise a local demo sign-in; `/account` lists your orders and links past guest orders by verified email |
| Checkout | Order created `pending_payment` with stock reserved; Stripe Payment Element in test mode, or simulated Stripe test cards when no keys are set |
| Payment confirmation | Stripe webhook or server-side PaymentIntent lookup, never the browser; one transaction writes payment, stock ledger, code redemption and `order.paid` to the outbox |
| Welcome offer | Pop-up after 6 s or on exit intent (7-day suppression), email via Klaviyo double opt-in or SMS via Twilio Verify; unique single-use `KONNEX10-XXXX` code, first order only, 30 days |
| Hero sign-up | "Latest offers" list, same path |
| Analytics | GA4 ecommerce `dataLayer` (view_item_list, select_item, view_item, add_to_cart, remove_from_cart, view_cart, begin_checkout, add_shipping_info, add_payment_info, purchase); Consent Mode v2 defaults to denied before any tag; GTM loads only when `NEXT_PUBLIC_GTM_ID` is set; separate analytics and marketing consent; `sign_up` and `kx_identify` (Klaviyo/Meta only); `event_id` on every event; first-party copy to `product_event` after analytics consent. Container generated from `src/lib/gtm/container.ts` into `gtm/konnex-container.json` (`npm run gtm:export`), see docs/tag-management.md |
| Architect view | Panel showing how each page renders, the integration modes and a live log of every API call and dataLayer push |

## Test cards (Stripe test mode or the simulator)

| Card | Result |
| --- | --- |
| 4242 4242 4242 4242 | Succeeds |
| 4000 0027 6000 3184 | Asks for 3D Secure |
| 4000 0000 0000 9995 | Declined |

## Integrations and their stubs

| Service | Without keys | With keys |
| --- | --- | --- |
| Stripe | Simulated test cards, same confirmation path | Payment Element, PaymentIntents, webhook straight to the API at `/webhooks/stripe` (`stripe listen --forward-to localhost:4000/webhooks/stripe`). Secret keys live with the API; live keys are refused |
| Klaviyo | Demo inbox in the pop-up confirms the sign-up | Client Subscriptions API with the public key; Klaviyo's webhook confirms via `/api/signup/confirm` with `x-konnex-webhook-secret` |
| Twilio | Demo phone shows the one-time code (hashed in `signup`) | Verify for the code, Messaging sends the welcome code (trial: verified numbers only) |
| GTM | Events stay in `window.dataLayer` (shown in the architect view) | Container fans out to GA4, Meta, TikTok and Klaviyo under Consent Mode v2, using the vendor IDs from `NEXT_PUBLIC_GA4_ID`, `_META_PIXEL_ID`, `_TIKTOK_PIXEL_ID`, `_KLAVIYO_PUBLIC_KEY` |

## Database changes

`db/migrations/0010_signup.sql` adds `signup`: marketing sign-ups that
arrive before someone is a customer, holding the welcome code until
checkout links it to a customer record.

Placing orders locally changes the data, so two seed-snapshot checks in
`db/checks.sql` (exactly 2,500 customers; metrics refreshed) fail until you
run `scripts/db-reset.sh` again. The integrity checks (stock ledger, welcome
codes, consent) keep passing.

## Tests

`npm test -w apps/web` runs the Vitest unit tests (filters); pricing,
delivery, VAT and code rules are tested in `packages/commerce`. CI's
storefront job starts the local API on a freshly seeded database, builds
the app against it and smoke-tests the running server, including a full
checkout with a simulated card and the order email.
