# Phase 1: the Konnex database

What phase 1 delivers, how to rebuild it, and what is in it. Numbers are from
`scripts/db-reset.sh` on PostgreSQL 16 with the default seed.

## Rebuild in one command

```bash
DATABASE_URL=postgres://postgres@localhost:5432/konnex scripts/db-reset.sh
```

This drops the schemas, applies the 9 migrations, generates the seed,
loads it, refreshes the RFM metrics and runs 17 data checks. It takes about
7 seconds and is the phase 1 gate. CI runs it on every pull request against
a Postgres 16 service container.

## Shape

45 tables in the `konnex` schema across six domains (catalogue, inventory,
customers and CRM, channels and partners, orders and marketing,
integration), plus the `analytics` schema of 7 reporting views. About 70 MB
loaded, well inside the RDS free tier's 20 GB.

## The data

| | |
| --- | --- |
| Products / SKUs | 100 / 836, identical to the demo shop |
| Customers | 2,500 (351 signed up but never ordered) |
| Orders (not cancelled) | 4,915 worth £1.13m, average £230.91 |
| By channel | Web 3,876 · eBay 509 · TikTok Shop 359 · Partner API 171 |
| Email / SMS consent | 1,388 of 2,500 / 516 of 975 with a mobile |
| Campaign sends | ~15,000 across 21 campaigns; 303 orders (£58.7k) attributed to clicks |
| Welcome codes redeemed | 206 |
| Units returned | 7.3% overall; 14% for insulated jackets and boots, 2% for head torches |
| Product events | ~165,000 across ~51,000 sessions |

### RFM segments

| Segment | Customers | Avg lifetime spend | Avg orders |
| --- | --- | --- | --- |
| Lapsed | 671 | £413.99 | 1.88 |
| Needs attention | 580 | £361.00 | 1.58 |
| Prospect | 351 | £0 | 0 |
| Promising | 249 | £509.17 | 2.44 |
| New | 245 | £190.62 | 1.00 |
| At risk | 203 | £765.63 | 3.99 |
| Champions | 124 | £1,234.89 | 5.44 |
| Loyal | 77 | £1,102.53 | 5.22 |

## Questions to try

```sql
-- Who to win back: high-value customers drifting away
SELECT c.first_name, c.last_name, m.total_spend_pence / 100.0 AS spend, m.recency_days
FROM konnex.customer_metrics m JOIN konnex.customer c ON c.id = m.customer_id
WHERE m.rfm_segment = 'at_risk' ORDER BY m.total_spend_pence DESC LIMIT 10;

-- Products people look at but don't buy
SELECT product, view_sessions, view_to_purchase_pct
FROM analytics.product_funnel WHERE view_sessions > 200 ORDER BY view_to_purchase_pct LIMIT 10;

-- Which sizes come back most
SELECT * FROM analytics.returns_by_size WHERE category = 'Walking boots' ORDER BY return_rate_pct DESC;

-- Stock about to run out
SELECT * FROM analytics.stock_cover WHERE days_of_cover < 21 ORDER BY days_of_cover;

-- Typo-tolerant search ("did you mean")
SELECT name, word_similarity('fellwik jaket', name) AS score
FROM konnex.product ORDER BY score DESC LIMIT 5;
```

## What comes later

- The migration Lambda and the RDS instance arrive with the data stack in
  CDK; until then the database runs locally or in CI.
- `external_ref` is empty until the Salesforce and Klaviyo adapters run in
  phase 4. `event_outbox` fills from phase 3 checkout.
- Product images (`product_image.s3_key`) point at S3 keys that the image
  pipeline will fill.
