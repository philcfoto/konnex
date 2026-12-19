# 0003: GitHub Actions reaches AWS through OIDC; no access keys

**Context.** The repository is public. Long-lived AWS keys stored as GitHub
secrets are the most common way small projects leak cloud access.

**Decision.** An IAM OIDC provider trusts GitHub's token issuer. Two roles:

| Role | Who can assume it | What it can do |
| --- | --- | --- |
| `konnex-github-deploy` | Workflows on `main` only (push, schedule, manual run) | Assume the CDK bootstrap roles in eu-west-2 and us-east-1 |
| `konnex-github-plan` | Pull requests from this repository | Assume the read-only CDK lookup role, for `cdk diff` |

Neither role has AWS permissions of its own and neither policy contains a
wildcard. The `Konnex-Foundation` stack that creates them is deployed by hand
and is excluded from CI, so CI can never widen its own access.

**Consequences.** No secret to rotate or leak; fork PRs get no AWS access at
all. The cost is a one-off manual deploy of the foundation stack.
