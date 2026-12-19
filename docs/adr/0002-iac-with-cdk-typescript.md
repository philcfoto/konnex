# 0002: AWS CDK in TypeScript, with cdk-nag and guardrail aspects

**Context.** The whole stack must deploy and tear down in one command, and
the storefront and Lambdas are TypeScript.

**Decision.** AWS CDK v2 in TypeScript under `infra/`. Every synth runs
cdk-nag's AWS Solutions rules and a Konnex guardrail aspect that fails the
build if a log group keeps logs longer than 7 days. Every resource is tagged
`project=konnex` for cost allocation.

**Consequences.** One language across app and infrastructure, unit-testable
infrastructure (Jest assertions), and cost and security rules that are
enforced by the build rather than by memory. Terraform would be equally
valid and more portable across clouds; CDK wins here on AWS depth and one
toolchain.
