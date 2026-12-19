# 0006: PostgreSQL is the hub, with one system of record per domain

**Context.** Konnex is relational at its core: products have variants,
variants have stock, orders have lines, customers have addresses and a
consent history. Checkout must not oversell, and an order must commit
together with the event that announces it (ADR 0005). At the same time
Stripe, Klaviyo, Salesforce, eBay and TikTok Shop each own data that Konnex
only copies.

**Decision.** RDS PostgreSQL 16 (db.t4g.micro, single-AZ) holds catalogue,
stock, customer identity, consent, orders and discount codes. Every customer
has a stable `customer_ref` UUID that other systems store as their external
key (Salesforce External ID, Klaviyo `external_id`, Stripe metadata), mapped
in `external_ref`. Payments belong to Stripe, email engagement to Klaviyo,
cases and tasks to Salesforce, marketplace orders to their marketplace until
imported. Consent changes made anywhere land in PostgreSQL first.

Full-text search (`tsvector`), typo tolerance (`pg_trgm`), JSONB address
snapshots and SQL segments mean no OpenSearch or separate analytics store.

**Consequences.** One transactional store keeps money and stock correct, and
the free tier covers it. "Single source of truth" is honestly "one owner per
domain", so a nightly reconcile job records drift in `integration_issue`.
RDS bills by the hour once credits end, so the dev stage stops on a schedule.
Rejected: DynamoDB as primary store (awkward joins and reports), Aurora
Serverless v2 (no free tier, minimum capacity always bills), MySQL (fewer
built-in search features).
