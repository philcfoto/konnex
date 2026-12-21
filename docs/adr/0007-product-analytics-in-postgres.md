# 0007: Product analytics in PostgreSQL, behind a GA4-shaped data layer

**Context.** Product questions (what is viewed but not bought, which sizes
come back, days of stock cover, revenue by channel and campaign) need
behavioural events joined to orders and stock. A warehouse (Redshift,
Snowflake) would cost more than the rest of the demo combined.

**Decision.** The storefront pushes GA4 ecommerce events to a `dataLayer`
after consent; Google Tag Manager forwards them to GA4, Meta, TikTok and Klaviyo (ADR 0012).
The same events are sent server-side into `product_event`, a table
partitioned by year. Reporting views live in an `analytics` schema that the
read-only `konnex_reporting` role can query: `product_sales`,
`product_funnel`, `stock_cover`, `returns_by_size`,
`revenue_by_channel_month`, `campaign_performance`, `segment_summary`.

**Consequences.** One SQL query can join a view event to an order line, a
stock level and a customer segment, which a third-party analytics tool
cannot do. Old partitions drop instantly to keep storage inside the free
tier. If volume outgrows PostgreSQL, the next step is a nightly export of
`product_event` to S3 as Parquet, queried with Athena, without changing the
views' consumers.
