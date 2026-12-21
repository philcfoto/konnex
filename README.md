# Konnex

Konnex is a demo UK outdoor retailer built to show solutions architecture end
to end: storefront, search, checkout, payments, CRM, email and SMS marketing,
advertising and analytics, on AWS, as code.

> **Demo only.** No real products, customers or payments. Payments run in
> Stripe test mode and messages reach verified addresses only. Product
> names, brands and images are synthetic.

## Status

| Phase | What | State |
| --- | --- | --- |
| 0 | Foundations: account, guardrails, DNS, certificates, keyless CI | In progress |
| 1 | Data and catalogue: schema, seed of 100 products and 2,500 customers, analytics views | Built locally ([docs](docs/phase-1-database.md)) |
| 2 | Storefront: Next.js, search, Core Web Vitals and WCAG 2.2 AA in CI | Built locally ([apps/web](apps/web/README.md)): catalogue, search, basket, Stripe test checkout, welcome offer, GA4 dataLayer |
| 3 | Checkout and payments: Cognito, Stripe test mode, event outbox | Built and tested locally ([services/api](services/api/README.md), [setup](docs/phase-3-setup.md)): HTTP API in two zones, RDS with IAM auth, DynamoDB event table, Cognito sign-in, order emails; the storefront now runs on the API |
| 4 | CRM and marketing: Klaviyo, Twilio, Salesforce, welcome offer flows | Built and tested locally with stand-in vendors ([ADR 0010](docs/adr/0010-crm-and-marketing-sync.md), [setup](docs/phase-4-setup.md)): customer sync to Salesforce and Klaviyo on one customer id, Salesforce CDC back via Event Relay and EventBridge, unsubscribe and STOP webhooks, welcome flow events and SMS reminder, nightly reconcile |
| 5 | Advertising and analytics: consent, GA4, Meta CAPI, Merchant feed | Not started |
| 6 | Hardening and demo: alarms, load test, Well-Architected review | Not started |

## Architecture in one paragraph

A Next.js storefront on Amplify Hosting over an API Gateway HTTP API and
Lambda, with PostgreSQL on RDS as the system of record, all in eu-west-2.
Lambdas that touch the database stay in the VPC; anything that calls a third
party runs outside it, fed by a DynamoDB event table, so there is no NAT
gateway (ADR 0005). Everything is AWS CDK in TypeScript and the whole stack
deploys and destroys from GitHub Actions with no stored AWS keys (ADR 0003).

## Repository layout

```
infra/          AWS CDK app (TypeScript): stacks, guardrail aspects, tests
apps/web/       Next.js storefront (phase 2), a backend-for-frontend over the API
services/api/   The Konnex API: Lambda handlers, routes, domain logic (phases 3 and 4)
salesforce/     Salesforce metadata: Contact fields, integration permission set, CDC channel
packages/       Code shared by the API and the storefront (pricing rules, types)
db/migrations/  Versioned SQL migrations; db/checks.sql data checks
seed/           Deterministic synthetic data generator (Python + Faker)
docs/adr/       Architecture decision records
scripts/        CI helpers
.github/        Workflows and Dependabot
```

## Stacks

| Stack | Region | Deployed by | Contents |
| --- | --- | --- | --- |
| `Konnex-Foundation` | eu-west-2 | Hand, once | GitHub OIDC provider and roles, AWS Budgets alerts, konnex.co.uk hosted zone |
| `Konnex-Certificate` | eu-west-2 | CI | Apex + wildcard ACM certificate for regional services |
| `Konnex-EdgeCertificate` | us-east-1 | CI | Apex + wildcard ACM certificate for CloudFront |
| `Konnex-dev-App` | eu-west-2 | CI; destroyed nightly | The application: VPC (no NAT), RDS PostgreSQL, Cognito, HTTP API and functions, DynamoDB event table, alarms |
| `Konnex-demo-App` | eu-west-2 | CI | The application |

## Guardrails built into synth

- **cdk-nag** AWS Solutions rules run on every synth; errors fail the build.
- **Log retention**: any log group without a 7-day-or-shorter retention fails
  the build.
- **Tags**: `project=konnex`, `stage`, `managed-by`, `repo` on every resource.
- **Budgets**: forecast alerts at $5, $20 and $50, with credits excluded so
  the alerts track real usage.

## CI/CD

| Workflow | Trigger | Does |
| --- | --- | --- |
| CI | Every PR and push to `main` | Lint, type check, unit tests, `cdk synth` (with cdk-nag); database rebuild and checks; API integration tests and a full checkout through the storefront against the local API; on PRs, a read-only `cdk diff` posted as a comment |
| Deploy | Push to `main`, or by hand | Deploys certificates and dev, then demo, and checks the deployed version |
| Destroy | Nightly at 02:00 UTC (dev), or by hand | Tears a stage down |
| Phase 0 gate | By hand | Deploys dev, verifies it, destroys it |

## Working locally

```bash
npm ci
npm test          # Jest assertions on the synthesised templates
npm run lint
npm run synth     # runs cdk-nag and the guardrails

# Database (needs psql and Python 3.12+)
pip install -r seed/requirements.txt
DATABASE_URL=postgres://postgres@localhost:5432/konnex npm run db:reset

# API (:4000) and storefront (http://localhost:3000); see services/api/README.md
cp services/api/.env.example services/api/.env.local
cp apps/web/.env.example apps/web/.env.local
npm run migrate -w services/api
npm run dev
```

## Setting up a fresh account

See [docs/phase-0-setup.md](docs/phase-0-setup.md), then [docs/phase-3-setup.md](docs/phase-3-setup.md) for the API, demo data and integration keys, then [docs/phase-4-setup.md](docs/phase-4-setup.md) for Salesforce, Klaviyo and Twilio. To browse the database from DataGrip, IntelliJ or VS Code, see [docs/database-access.md](docs/database-access.md).
