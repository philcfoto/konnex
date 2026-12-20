# Konnex storefront

Next.js 16 (App Router, Cache Components) over the phase 1 PostgreSQL
database. Mobile first; the UX follows the prototype in the blueprint site.
Design decisions: [ADR 0008](../../docs/adr/0008-storefront-rendering-and-data-access.md).

## Run it locally

```bash
# 1. Build the database (PostgreSQL 16, see docs/phase-1-database.md)
DATABASE_URL=postgres://postgres:postgres@localhost:5432/konnex scripts/db-reset.sh

# 2. Configure and start the storefront
cp apps/web/.env.example apps/web/.env.local   # only DATABASE_URL is required
npm ci
npm run dev                                     # http://localhost:3000
```

`npm run build -w apps/web && npm run start -w apps/web` runs the
production build. The build reads the catalogue from the database to
prerender every product page, so the database must be up.

## What is in it

| Area | How |
| --- | --- |
| Catalogue | One cached query (`getCatalogue`, `'use cache'`, tag `catalogue`); home, 11 categories and 100 product pages prerendered |
| Variants | Colour and size pickers, per-colour art, live stock from `/api/stock/[slug]` |
| Search | PostgreSQL `tsvector` with prefix matching, `pg_trgm` "did you mean" (try `jakcet`) |
| Filters | Gender, size, colour, brand, price, stock, sale and sort, all in the URL |
| Basket | `basket` and `basket_line` rows; id in an httpOnly cookie |
| Checkout | Order created `pending_payment` with stock reserved; Stripe Payment Element in test mode, or simulated Stripe test cards when no keys are set |
| Payment confirmation | Stripe webhook or server-side PaymentIntent lookup, never the browser; one transaction writes payment, stock ledger, code redemption and `order.paid` to the outbox |
| Welcome offer | Pop-up after 6 s or on exit intent (7-day suppression), email via Klaviyo double opt-in or SMS via Twilio Verify; unique single-use `KONNEX10-XXXX` code, first order only, 30 days |
| Hero sign-up | "Latest offers" list, same path |
| Analytics | GA4 ecommerce `dataLayer` (view_item_list, select_item, view_item, add_to_cart, remove_from_cart, view_cart, begin_checkout, add_shipping_info, add_payment_info, purchase); Consent Mode v2 defaults to denied before any tag; GTM loads only when `NEXT_PUBLIC_GTM_ID` is set; first-party copy to `product_event` after consent |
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
| Stripe | Simulated test cards, same confirmation path | Payment Element, PaymentIntents, webhook at `/api/stripe/webhook` (`stripe listen --forward-to localhost:3000/api/stripe/webhook`). Live keys are refused |
| Klaviyo | Demo inbox in the pop-up confirms the sign-up | Client Subscriptions API with the public key; Klaviyo's webhook confirms via `/api/signup/confirm` with `x-konnex-webhook-secret` |
| Twilio | Demo phone shows the one-time code (hashed in `signup`) | Verify for the code, Messaging sends the welcome code (trial: verified numbers only) |
| GTM | Events stay in `window.dataLayer` (shown in the architect view) | Container fans out to GA4, Meta and TikTok under Consent Mode v2 |

## Database changes

`db/migrations/0010_signup.sql` adds `signup`: marketing sign-ups that
arrive before someone is a customer, holding the welcome code until
checkout links it to a customer record.

Placing orders locally changes the data, so two seed-snapshot checks in
`db/checks.sql` (exactly 2,500 customers; metrics refreshed) fail until you
run `scripts/db-reset.sh` again. The integrity checks (stock ledger, welcome
codes, consent) keep passing.

## Tests

`npm test -w apps/web` runs the Vitest unit tests (pricing, delivery, VAT,
codes, filters). CI's storefront job builds the app against a freshly
seeded database and smoke-tests the running server.
