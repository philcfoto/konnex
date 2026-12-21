# Phase 3 setup: the API in AWS

Phase 3 adds the Konnex API (ADR 0009) to each app stack: a VPC with no NAT
gateway, PostgreSQL on RDS, a Cognito user pool, the HTTP API with its
functions, and the DynamoDB event table. Everything below happens once the
phase 0 steps are done (AWS account, foundation stack, `AWS_ACCOUNT_ID`
repository variable). Until then, all of it runs locally and in CI.

## What a merge to main does

The deploy workflow deploys `Konnex-dev-App` and `Konnex-demo-App` as
before. On each deploy the migration custom resource applies any new file
in `db/migrations` and creates the `konnex_api` database role (RDS IAM
auth, no password). The first deploy takes about 15 minutes, mostly RDS.

Expected running cost per stage: RDS `db.t4g.micro` and 20 GB gp3 are in the
free tier for 12 months (about £12 a month after). Lambda, API Gateway,
DynamoDB (5/5 provisioned), Cognito Lite (up to 10,000 users) and SES at
demo volumes stay within free allowances. No NAT gateway, no interface
endpoints.

## 1. Optional repository variables

In GitHub, **Settings > Secrets and variables > Actions > Variables**:

| Variable | Example | Used for |
| --- | --- | --- |
| `STOREFRONT_URL_DEV` | `https://main.xxxx.amplifyapp.com` | Cognito callback and logout URLs, revalidation hook |
| `STOREFRONT_URL_DEMO` | `https://konnex.co.uk` (the default) | The same for demo |
| `ORDER_EMAIL_FROM` | `orders@konnex.co.uk` | Sender of order confirmations (must be verified in SES) |

Without them, dev points at `http://localhost:3000` and order emails are
logged instead of sent.

## 2. Load the demo data

After the first deploy, from CloudShell (or anywhere with AWS credentials
and Python 3.12), in a clone of the repo:

```bash
scripts/aws-seed.sh dev
```

It generates the same dataset as `scripts/db-reset.sh`, uploads it to the
stage's seed bucket and has the migration function load it inside the VPC.
Run it again any time to reset a stage's demo data. The dev stage is
destroyed nightly (database included), so seed dev after each redeploy;
demo keeps its database (deletion protection, snapshot on delete).

## 3. Add the integration keys

Each key is a SecureString parameter under `/konnex/<stage>/`. A missing
key leaves that integration as a labelled stub, so add only what you need:

```bash
aws ssm put-parameter --type SecureString --name /konnex/dev/STRIPE_SECRET_KEY --value sk_test_...
```

| Parameter | Where to get it |
| --- | --- |
| `STRIPE_SECRET_KEY` | Stripe dashboard, test mode, Developers > API keys (`sk_test_`; live keys are refused) |
| `STRIPE_WEBHOOK_SECRET` | Stripe test mode, Developers > Webhooks > add endpoint `<ApiUrl>/webhooks/stripe` with the `payment_intent.succeeded` event; copy the signing secret |
| `KLAVIYO_PUBLIC_KEY`, `KLAVIYO_WELCOME_LIST_ID`, `KLAVIYO_OFFERS_LIST_ID`, `KLAVIYO_WEBHOOK_SECRET` | Klaviyo account settings and lists |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`, `TWILIO_MESSAGING_SERVICE_SID` | Twilio console (trial: verified numbers only) |
| `REVALIDATE_SECRET` | Any long random string; the same value goes in the storefront's environment |

Functions read parameters at cold start. After adding one, run the deploy
workflow again (or wait for functions to recycle).

For order emails, verify the `ORDER_EMAIL_FROM` address (or the domain) in
SES in eu-west-2. While SES is in its sandbox, it only delivers to verified
addresses, which is enough for the demo.

## 4. Point the storefront at the API

In Amplify (or `apps/web/.env.local`), set these from the stack outputs:

| Storefront variable | Stack output |
| --- | --- |
| `KONNEX_API_URL` | `ApiUrl` |
| `COGNITO_DOMAIN` | `CognitoDomain` |
| `COGNITO_CLIENT_ID` | `UserPoolClientId` |
| `REVALIDATE_SECRET` | the same value as the SSM parameter |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe test publishable key (`pk_test_`) |
| `NEXT_PUBLIC_SITE_URL` | the storefront URL |

For GA4, Meta, TikTok and Klaviyo tags, add the `NEXT_PUBLIC_GTM_ID` and
vendor ID variables in [tag-management.md](tag-management.md).

## 5. The phase 3 gate

A test order runs end to end, confirmed by the Stripe webhook:

1. Add a product to the basket and check out with card `4242 4242 4242 4242`.
2. In the Stripe dashboard, the webhook delivery to `/webhooks/stripe`
   shows `200`.
3. The order page says "Thank you, your order is confirmed", the
   confirmation email arrives (to a verified address), and the
   `Konnex-<stage>-App` alarms stay green (no messages in the event DLQ).

CI already proves the same path locally on every pull request, with the
simulated card standing in for Stripe.
