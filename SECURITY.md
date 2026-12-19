# Security

Konnex is a public demo. It holds no real customer data, takes no real
payments (Stripe test mode) and sends email/SMS only to verified addresses.

- No AWS access keys exist for this project. GitHub Actions reaches AWS with
  short-lived OIDC credentials, and only from the `main` branch (deploy) or
  pull requests from this repository (read-only diff).
- Third-party secrets live in AWS SSM Parameter Store, never in this repo.
- GitHub secret scanning and push protection are on.

If you spot a problem, please open a private security advisory on the repo.
