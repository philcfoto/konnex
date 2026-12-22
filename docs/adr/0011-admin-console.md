# 0011: The admin console: /admin on the storefront, its own function and database user

**Context.** Konnex needs a back office for the catalogue, stock, orders,
customers, marketing and integrations, so day-to-day work doesn't need a SQL
client. ADR 0006 leaves rich CRM work in Salesforce, so the console is for
operations. The demo runs on the AWS Free plan, so a second Amplify app,
a container (Directus, Appsmith) or a database reachable from the internet
(Retool) all cost money or break ADR 0005 and 0009. Off-the-shelf admin
tools would also write to tables directly and skip the outbox, so
Salesforce and Klaviyo would drift.

**Decision.**

- **UI:** a `/admin` section of the Next.js storefront (`apps/web/src/app/admin`)
  with its own layout. The storefront moves into an `(shop)` route group, so
  the console loads none of the shop's chrome, tag manager, consent banner or
  pop-up. It is server-rendered and never cached.
- **Who:** users in the Cognito `admin` group (created in phase 3). They sign
  in through the same hosted sign-in as shoppers, and the group arrives in the
  ID token. Locally, the demo sign-in puts `admin@konnex.local` (or
  `KONNEX_DEV_ADMINS`) in the group.
- **API:** `/admin/*` routes on the HTTP API, served by a separate **AdminApi**
  function in the VPC. Every route sits behind the JWT authoriser, and the
  router checks the `admin` group again in the function, so a shopper's valid
  token gets a 403.
- **Database:** AdminApi logs in as `konnex_console` (IAM authentication, no
  password), a member of `konnex_admin_app`. That role reads everything
  `konnex_reporting` reads and writes only what the console's actions need,
  column by column (for example `UPDATE (status) ON orders`). Each new action
  adds its grants in its own migration.
- **Writes:** each one runs in one transaction with an `admin_audit` row
  (actor, before, after) and an outbox event, then relays like any other
  write. The console role can insert audit rows but never change or delete
  them.

**Consequences.**

- No new hosting cost: one more Lambda and no new Amplify app, domain or
  certificate.
- The shop and the console deploy together, so a broken admin build blocks a
  storefront release. The admin API is the boundary, so the UI can move to
  `admin.konnex.co.uk` later without touching it.
- The admin role's grants are the console's feature list. A test logs in as
  that role and checks that it can't write anything else.
- Built in steps: (1) dashboard, orders, dispatch, audit log; (2) catalogue
  and stock editing with storefront revalidation (`0014_admin_catalogue.sql`); (3) customers and
  marketing: consent, notes, codes and Salesforce/Klaviyo re-sync
  (`0015_admin_customers.sql`), then full profile and address editing at
  Phil's request (`0017_admin_customer_edit.sql`; PostgreSQL owns these
  fields and Salesforce edits to them are overwritten by the next sync); (4) integrations screen: issue queue, retry and dismiss, reconcile and
  backfill on demand through the outbox and Notify, outbox relay
  (`0016_admin_integrations.sql`, which adds `integration_run`).

**Correction, 22 December 2026.** The console's login was first called
`konnex_admin`, which is also the database owner RDS creates. Granting it
`rds_iam` switched the owner to token-only sign-in, so the next migration
failed, and the console ran with the owner's rights. The console now logs in as
`konnex_console`; the migration function undoes the grant and refuses to set up
the owner as a function login.
