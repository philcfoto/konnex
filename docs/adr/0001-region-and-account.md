# 0001: One fresh AWS account in eu-west-2 on the Free plan

**Context.** Konnex is a UK demo brand that must cost nothing to build. New
AWS accounts start on the Free plan: up to $200 of credits for up to six
months, after which the account is suspended unless upgraded.

**Decision.** A dedicated, fresh account, created at the start of phase 0,
with every workload resource in eu-west-2 (London). us-east-1 is used only
for the CloudFront certificate, which AWS requires there.

**Consequences.** UK data residency is a clean story for a UK retailer. The
build has a six-month window, so the plan targets 14 weeks. A single account
is a demo simplification; production would use AWS Organizations with
separate accounts per environment and a management account for billing.
