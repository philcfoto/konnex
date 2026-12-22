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
| Customers (`/admin/customers`) | Search by name, email or customer ID, and filter by RFM segment. Highest spend first, 50 a page, with email and SMS consent and whether the customer has reached Salesforce and Klaviyo. |
| Customer (`/admin/customers/…`) | Value (orders, spend, RFM score, segments), addresses, orders, consent and its history, Salesforce and Klaviyo IDs, open sync issues, notes, Salesforce cases, discount codes, recent campaigns and admin changes. You can **edit the name, email, mobile and date of birth**, **add, edit or remove addresses**, **turn email or SMS marketing on or off** (only when the customer asked), **add a note**, **issue a goodwill code**, **expire a code** and **send the customer to Salesforce and Klaviyo again**. The email of a customer with a login can't be changed here yet: it is their Cognito sign-in, and the admin function can't reach Cognito. |
| Marketing (`/admin/marketing`) | Consent rates, sign-ups by channel and form, RFM segments with a **CSV download** (only customers with email consent, every download logged), campaign results, discount code take-up, and **issue or expire a promotion code**. |
| Integrations (`/admin/integrations`) | Customers linked to Salesforce and Klaviyo, the `integration_issue` queue (open or resolved, by system and problem) with the customer or order behind each issue, recent reconcile and backfill runs, and the outbox (waiting events and the latest 15). You can **retry** an issue (the customer goes through the normal sync again, and the issue closes itself when that works), **dismiss** an issue you handled by hand (with a note), **start a reconcile or a backfill**, and **relay waiting outbox events now**. |
| Audit log (`/admin/audit`) | Every change made in the console: who, when, before and after. |

Every change is one transaction with an audit row and an outbox event:

| Action | Writes | Event |
| --- | --- | --- |
| Mark an order dispatched | `shipment`, `orders.status` | `order.dispatched` |
| Edit a product | `product` copy, status, "New" badge | `product.changed` |
| Change a price | closes the open `price` row, adds the next one (history kept) | `product.changed` |
| Book stock in or out | `stock_movement`, `stock_level.on_hand` (never below reserved) | `stock.adjusted` |
| Edit a customer's details | changed `customer` fields only (email unique among live customers; removing the phone also withdraws SMS consent) | `customer.changed` (reason `admin_edit`) |
| Add, edit or remove an address | `address` (one default kept) | `customer.changed` (reason `admin_edit`) |
| Turn marketing consent on or off | a new `consent` row with source `admin` (SMS needs a phone number) | `customer.changed` |
| Add a note | `crm_note` | none |
| Send to Salesforce and Klaviyo again | nothing | `customer.changed` (reason `admin_resync`) |
| Issue a code | `discount_code` (single use, `SORRY-…` for a customer, your prefix or `KONNEX-…` otherwise, up to 50% off) | none |
| Expire a code | `discount_code.expires_at` set to now | none |
| Download a segment | nothing (audit row only) | none |
| Retry an integration issue | nothing (the sync resolves the issue) | `customer.changed` (reason `admin_retry`) |
| Dismiss an integration issue | `integration_issue.resolved_at` | none |
| Start a reconcile or backfill (3 per 10 minutes) | nothing; the run records itself in `integration_run` | `integration.run_requested`, which Notify passes to the Reconcile function |
| Relay waiting outbox events | `event_outbox.relayed_at` | the waiting events |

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
`konnex_console` database user are created on the next deploy. You only need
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
- The AdminApi function logs in to PostgreSQL as `konnex_console`, which can
  read everything but write only the columns the console's actions use. A
  test (`services/api/test/admin.test.ts`) runs the whole admin API as that
  role and checks it can't change customers, order totals or the audit log.
- The console's pages are server-rendered, never cached and not indexed.

The admin function sits in the VPC with no route to the internet, so the
console never calls Salesforce or Klaviyo itself: retries and runs go through
the outbox like every other change.
