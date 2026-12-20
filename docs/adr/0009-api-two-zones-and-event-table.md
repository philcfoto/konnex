# 0009: The Konnex API: two zones, IAM database auth and the event table

**Context.** ADR 0008 left the storefront talking straight to PostgreSQL,
which only works locally: Amplify runs Next.js outside our VPC and RDS is
private. ADR 0005 rules out a NAT gateway (about £30 a month, more than the
rest of the stack). Yet checkout must reach Stripe, sign-ups must reach
Klaviyo and Twilio, and order emails go through SES, all of which live on
the internet. Phil has no AWS account yet, so everything must also run and
be tested locally and in CI.

**Decision.** One API (API Gateway HTTP API) in front of Lambda functions
split into two zones that never need a NAT.

| Zone | Functions | Can reach |
| --- | --- | --- |
| Data (VPC, isolated subnets) | `DataApi` (catalogue, search, stock, basket, discount check, orders, account), `DataWorker` (commands, outbox relay, inbound events), `Migrate` | PostgreSQL; DynamoDB and S3 through free gateway endpoints. Nothing else |
| Edge (no VPC) | `EdgeApi` (checkout, Stripe webhook, sign-ups), `Notify` (order emails, storefront revalidation), `MigrateTrigger` | Stripe, Klaviyo, Twilio, SES, SSM; the data zone only by Lambda invoke |

- **Edge to data** is a synchronous Lambda invoke of `DataWorker` through
  a typed `DataPort`. Locally the same interface is a plain function call,
  so route code is identical in both places.
- **Data to edge** goes through the event table. `markPaid`, sign-up
  confirmation and the other writers put the event in `konnex.event_outbox`
  in the same transaction as the business change. The relay copies new
  rows to a DynamoDB table (conditional put on the event id, so a retry
  never duplicates), straight after the transaction and on a 5-minute
  schedule as a safety net. DynamoDB Streams, filtered by `direction`,
  feed `Notify` (outbound) and `DataWorker` (inbound, such as a verified
  Stripe webhook). Failures retry with bisecting and land in an SQS dead
  letter queue with an alarm. Events expire after 30 days (TTL).
- **Database credentials**: the API connects as `konnex_api` (a member of
  `konnex_app`) with RDS IAM authentication. Tokens are signed locally in
  the function, so no call leaves the VPC and the API holds no password.
  The admin secret is read only by `MigrateTrigger` (outside the VPC,
  where Secrets Manager is reachable without a paid interface endpoint),
  which passes it to `Migrate` in the invoke payload on each deploy. A
  hash of `db/migrations` is the custom resource's input, so a deploy runs
  migrations only when they change. Demo data loads from S3 the same way
  (`scripts/aws-seed.sh`).
- **Sign-in**: Cognito user pool (Lite plan), hosted UI, authorisation code
  flow with PKCE. The storefront keeps the ID token in an httpOnly cookie;
  the API's JWT authoriser protects `/account` only. An account links to
  past orders by Cognito subject, or once by verified email. Locally an
  HMAC-signed dev token stands in for Cognito.
- **Order access**: every order has a random `view_token` (migration
  0011). Viewing, paying for or replacing an order needs number and token,
  which the storefront holds in httpOnly cookies, so order numbers are not
  guessable keys.
- **Storefront**: Next.js becomes a backend-for-frontend. The browser
  still calls same-origin `/api/*` route handlers, which call the Konnex
  API and manage cookies; pages and components did not change.
- **Secrets**: third-party keys live in SSM Parameter Store under
  `/konnex/<stage>/` (SecureString) and load at cold start. Nothing secret
  is in CloudFormation or the public repo. Stripe live keys are refused.

**Consequences.** No NAT, no interface endpoints, no RDS Proxy: the fixed
cost stays at the database (free tier for 12 months, then about £12 a
month). A checkout is one invoke hop more than a monolith, a few tens of
milliseconds warm. Data functions in a VPC have slower cold starts (about
a second); acceptable for a demo, and provisioned concurrency is the fix
if it ever matters. `npm run dev` runs the whole API as one Node process
with an in-process event bus, and CI runs a real end-to-end checkout
against it. Integration functions can now fail independently of the order
itself: the order is paid when Stripe says so, and the email follows,
retried from the stream.
