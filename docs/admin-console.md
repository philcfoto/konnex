# Admin console

The back office lives at `/admin` on the storefront (ADR 0011). It has
these screens:

| Screen | What it does |
| --- | --- |
| Dashboard (`/admin`) | Revenue, orders, average order and new customers for 7, 30 or 90 days, compared with the period before. Revenue per day, top products, channels, orders by status, low stock, and alerts for orders waiting to dispatch, open integration issues and unrelayed outbox events. |
| Orders (`/admin/orders`) | Search by order number, email or name, and filter by status. 50 orders a page. |
| Order (`/admin/orders/KX-…`) | Lines and totals, customer, address, payment, shipments, returns, the order's outbox events and its admin changes. A paid order can be **marked as dispatched** with a carrier and tracking number. |
| Products (`/admin/products`) | Search by name, brand or SKU, and filter by category and status. Shows variants, price range and available stock. |
| Product (`/admin/products/…`) | Edit the name, tagline and description, set the status (draft, live or archived) and the "New" badge. Per variant: set the price and an optional was price, and book stock in or out (a receipt or an adjustment, with a PO or note). Shows recent stock movements, price history and admin changes. |
| Audit log (`/admin/audit`) | Every change made in the console: who, when, before and after. |

Every change is one transaction with an audit row and an outbox event:

| Action | Writes | Event |
| --- | --- | --- |
| Mark an order dispatched | `shipment`, `orders.status` | `order.dispatched` |
| Edit a product | `product` copy, status, "New" badge | `product.changed` |
| Change a price | closes the open `price` row, adds the next one (history kept) | `product.changed` |
| Book stock in or out | `stock_movement`, `stock_level.on_hand` (never below reserved) | `stock.adjusted` |

After a catalogue or stock change, the console expires the storefront's
cached catalogue at once, and the notify function also calls the
storefront's revalidation hook. So the shop shows the change on the next
page load.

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

1. Customers and marketing: consent corrections, notes, discount codes and
   Salesforce/Klaviyo re-sync. Rich CRM work stays in Salesforce.
2. Integrations: the `integration_issue` queue, retries and an on-demand
   reconcile.
