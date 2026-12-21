# 0008: Next.js storefront with Cache Components; one data-access boundary

*The single cached catalogue is replaced by [ADR 0013](0013-catalogue-at-5000-products.md).*

_Data access superseded by [ADR 0009](0009-api-two-zones-and-event-table.md): the storefront now reads and writes through the Konnex API._

**Context.** The storefront must be fast on mobile (Core Web Vitals), cheap
to serve, and honest about money and stock. Most pages are the same for
everyone; the basket, checkout and order pages are personal. Amplify
Hosting runs Next.js server code outside our VPC, so it cannot open a
connection to RDS, which stays private (ADR 0005).

**Decision.** Next.js 16 App Router with Cache Components and Partial
Prefetching.

- The whole catalogue (about 100 products and 836 variants) is one cached
  query, `getCatalogue()` with `'use cache'`, `cacheLife('hours')` and tag
  `catalogue`. Home, category and every product page are prerendered from
  it; listings filter and sort it in memory from the URL.
- Live stock is a small client island (`GET /api/stock/[slug]`), so a sale
  never forces a page rebuild. Paying for an order calls
  `revalidateTag('catalogue', 'max')`.
- Search queries PostgreSQL per request: `tsvector` with prefix matching,
  then `pg_trgm` for "did you mean".
- Basket, checkout and orders are route handlers over PostgreSQL. The order
  is created as `pending_payment` with stock reserved in one transaction,
  and becomes `paid` only when Stripe says so (webhook or a server-side
  PaymentIntent lookup), in one transaction that writes the payment, the
  stock ledger, the discount redemption and `order.paid` to the outbox.
- All SQL goes through `apps/web/src/lib/db.ts`. Locally it connects
  straight to PostgreSQL.

**Consequences.** Product pages are static HTML from the CDN and most
visits never touch a database. In AWS (phase 3) the route handlers' SQL
moves into the VPC data Lambdas behind the HTTP API, and `db.ts` is
replaced by an API client; page and component code does not change. Until
then the storefront runs locally or against a reachable database only.
Stripe, Klaviyo and Twilio run as labelled stubs until keys exist; Stripe
live keys are refused in code.
