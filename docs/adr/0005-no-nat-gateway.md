# 0005: No NAT gateway: an event table bridges the VPC and third parties

**Context.** The database sits in private subnets, so Lambdas that query it
run in the VPC. Calling Stripe, Twilio or SES from there needs a NAT gateway,
which bills by the hour whether used or not.

**Decision.** Data functions in the VPC talk only to PostgreSQL and to
DynamoDB through a free gateway endpoint. They write events to a DynamoDB
table; Streams trigger integration functions outside the VPC that call third
parties (a transactional outbox). Inbound webhooks flow back the same way.

**Consequences.** No fixed network cost and a clean seam between core data and
third parties, at the price of a little latency and eventual consistency on
side effects. Built in phase 3; recorded now because it shapes the network.
