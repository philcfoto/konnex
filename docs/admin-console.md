# Admin console

The back office lives at `/admin` on the storefront (ADR 0011). Step 1 has
these screens:

| Screen | What it does |
| --- | --- |
| Dashboard (`/admin`) | Revenue, orders, average order and new customers for 7, 30 or 90 days, compared with the period before. Revenue per day, top products, channels, orders by status, low stock, and alerts for orders waiting to dispatch, open integration issues and unrelayed outbox events. |
| Orders (`/admin/orders`) | Search by order number, email or name, and filter by status. 50 orders a page. |
| Order (`/admin/orders/KX-…`) | Lines and totals, customer, address, payment, shipments, returns, the order's outbox events and its admin changes. A paid order can be **marked as dispatched** with a carrier and tracking number. |
| Audit log (`/admin/audit`) | Every change made in the console: who, when, before and after. |

Marking an order dispatched writes the shipment, changes the status, adds an
`order.dispatched` outbox event and an audit row, all in one transaction.

## Try it locally

1. Start the API and the storefront as usual: `npm run dev`.
2. Open http://localhost:3000/admin and choose **Sign in**.
3. On the demo sign-in page, enter `admin@konnex.local`.

Only that email is put in the admin group, so any other email shows the
"No admin access" page. To make other emails admins locally, set
`KONNEX_DEV_ADMINS=you@example.com,other@example.com` for the storefront.

## Give someone admin access in AWS

Nothing to configure: the AdminApi function, its routes and the
`konnex_admin` database user are created on the next deploy. You only need
to put a Cognito user in the `admin` group.

1. Open the storefront and sign up through **Account**, so the user exists
   in Cognito.
2. In the AWS console, open **CloudFormation**, choose the stack
   `Konnex-demo-App`, open the **Outputs** tab and copy `UserPoolId`.
3. Open **CloudShell** (the `>_` icon in the top bar) and run this, with your
   user pool id and email in place of the examples:

   ```
   aws cognito-idp admin-add-user-to-group --user-pool-id eu-west-2_EXAMPLE --username you@example.com --group-name admin
   ```

4. Sign out of the storefront and sign in again, so the new ID token carries
   the group. Then open `/admin`.

You can also do step 3 in the console: **Amazon Cognito**, then **User
pools**, then the Konnex pool, then **Groups**, then **admin**, then **Add
user to group**.

## How it's protected

- Every `/admin/*` API route needs a Cognito token (API Gateway's JWT
  authoriser) and membership of the `admin` group (checked in the function).
  A shopper's valid token gets a 403.
- The AdminApi function logs in to PostgreSQL as `konnex_admin`, which can
  read everything but write only the columns the console's actions use. A
  test (`services/api/test/admin.test.ts`) runs the whole admin API as that
  role and checks it can't change customers, order totals or the audit log.
- The console's pages are server-rendered, never cached and not indexed.

## Coming next

1. Catalogue and stock editing, with storefront revalidation.
2. Customers and marketing: consent corrections, notes, discount codes and
   Salesforce/Klaviyo re-sync. Rich CRM work stays in Salesforce.
3. Integrations: the `integration_issue` queue, retries and an on-demand
   reconcile.
