# services

Backend code that runs in AWS Lambda.

| Package | What it is |
| --- | --- |
| [`api`](api/README.md) | The Konnex API (phase 3): data functions in the VPC, edge functions for Stripe, Klaviyo, Twilio and SES, the outbox relay and the migration functions. Runs locally as one Node process |

Shared pricing rules and types live in [`packages/commerce`](../packages/commerce),
used by both the API and the storefront. The infrastructure that deploys
these functions is in [`infra/lib/constructs`](../infra/lib/constructs).
