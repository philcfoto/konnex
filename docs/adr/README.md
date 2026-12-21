# Architecture decision records

Short records of the decisions that shape Konnex, each with the trade-off it
makes. Format: context, decision, consequences.

| ADR | Decision |
| --- | --- |
| [0001](0001-region-and-account.md) | One fresh AWS account in eu-west-2 on the Free plan |
| [0002](0002-iac-with-cdk-typescript.md) | AWS CDK in TypeScript, with cdk-nag and guardrail aspects |
| [0003](0003-github-oidc-no-keys.md) | GitHub Actions reaches AWS through OIDC; no access keys |
| [0004](0004-dns-delegation.md) | Keep the registrar, delegate konnex.co.uk to Route 53 |
| [0005](0005-no-nat-gateway.md) | No NAT gateway: an event table bridges the VPC and third parties |
| [0006](0006-postgres-system-of-record-per-domain.md) | PostgreSQL is the hub, with one system of record per domain |
| [0007](0007-product-analytics-in-postgres.md) | Product analytics in PostgreSQL, behind a GA4-shaped data layer |
| [0008](0008-storefront-rendering-and-data-access.md) | Next.js storefront with Cache Components; one data-access boundary |
| [0009](0009-api-two-zones-and-event-table.md) | The API in two zones (VPC data, edge integrations), IAM database auth, event table |
| [0010](0010-crm-and-marketing-sync.md) | CRM and marketing sync: one customer id, thin events, Salesforce CDC back through EventBridge |
| [0011](0011-admin-console.md) | Admin console at /admin, with its own VPC function and least-privilege database user |
| [0011](0011-database-access-for-people.md) | People reach PostgreSQL through an Instance Connect Endpoint and a stop-when-idle bastion, as a read-only IAM login |
| [0012](0012-tag-management-with-gtm.md) | Browser tags through one GTM container generated from code, IDs per stage, two consent purposes |
| [0013](0013-catalogue-at-5000-products.md) | Catalogue at 5,000 products: PostgreSQL filters, counts and pages; pages render on demand |
