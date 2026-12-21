# db/migrations

Plain versioned SQL, applied in filename order. In AWS a migration Lambda
applies any file not yet in `konnex.schema_migration` on every deploy;
locally, `scripts/db-reset.sh` rebuilds everything from nothing.

| File | Contents |
| --- | --- |
| `0001_init.sql` | Extensions (`pg_trgm`, `citext`), roles `konnex_app` and `konnex_reporting`, `konnex` schema, helpers |
| `0002_catalogue.sql` | Brand, category tree, product (with `search_vector`), attributes, images, variants, dated prices, promotions |
| `0003_inventory.sql` | Warehouse, stock level, append-only stock movement ledger |
| `0004_customers.sql` | Customer (`customer_ref` shared with other systems), address, consent history, segments, CRM notes, metrics |
| `0005_channels_partners.sql` | Sales channels, listings, stock buffers, partners, hashed API keys, affiliate links |
| `0006_orders_marketing.sql` | Campaigns and sends, discount codes, baskets, orders, lines, payments, shipments, returns, marketplace orders, commission, outbox |
| `0007_integration.sql` | `external_ref` ID map and `integration_issue` drift log |
| `0008_crm_functions.sql` | RFM segments and `refresh_customer_metrics(as_of)` |
| `0009_analytics.sql` | `product_event` (partitioned) and the `analytics` reporting views |
| `0010_signup.sql` | `signup`: marketing sign-ups that hold the welcome code before a customer exists |
| `0011_api.sql` | `orders.view_token`: random token needed to view, pay for or replace an order through the API |
| `0012_crm_sync.sql` | `crm_case` (copy of Salesforce cases), `signup.reminder_sent_at` for the welcome SMS reminder, issue index |
| `0013_reader.sql` | `konnex_reader`: read-only IAM login for people (DataGrip, VS Code, psql) through the bastion tunnel |
| `0018_catalogue_scale.sql` | For 5,000 products: kids, activities, search keywords, colour families, category artwork, a faster `available_stock` view |

Rules: money in integer pence, `timestamptz` everywhere, foreign keys on
every reference, checks on every enum-like column, soft delete on customers
for GDPR erasure. `db/checks.sql` proves the data obeys the business rules.
Never edit a migration that has shipped; add a new one.
