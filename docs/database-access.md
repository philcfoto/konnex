# Look at the Konnex database from your Mac

This gets you from a clean Mac to browsing every table (catalogue, orders,
customers, consent, campaigns and sends, CRM cases, analytics views) in
DataGrip, IntelliJ IDEA Ultimate or VS Code. Access is **read only**.

How it works (ADR 0011): your Mac opens an SSH tunnel through a free EC2
Instance Connect Endpoint to a tiny bastion inside the VPC, and from there to
PostgreSQL. Nothing is opened to the internet. You log in as
`konnex_reader` with a 15-minute IAM token instead of a password. The bastion
stops itself after 30 idle minutes; the script starts it again.

Run each command block on its own in **Terminal**. Paste one block, press
Return, wait for it to finish, then do the next.

## 1. Install the tools (once)

Install Homebrew if `brew --version` says "command not found":

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Install AWS CLI version 2:

```bash
brew install awscli
```

Check it is 2.32 or newer (`aws login` needs that):

```bash
aws --version
```

Install the PostgreSQL command-line client (optional, but handy for a quick check):

```bash
brew install libpq
```

```bash
brew link --force libpq
```

## 2. Sign in to AWS from Terminal

This opens your browser. Sign in as `phil-admin` (not root) and approve.

```bash
aws login --region eu-west-2
```

Check it worked; it prints your account ID and user:

```bash
aws sts get-caller-identity
```

The sign-in lasts up to 12 hours; run `aws login` again when the script says
you are not signed in.

## 3. Get the repo on your Mac (once)

```bash
mkdir -p ~/code
```

```bash
cd ~/code
```

```bash
git clone https://github.com/philcfoto/konnex.git
```

Later, to pick up changes:

```bash
cd ~/code/konnex && git pull
```

## 4. Open the tunnel

```bash
cd ~/code/konnex
```

```bash
scripts/db-connect.sh demo
```

The first time it creates an SSH key in `~/.konnex/ssh`, starts the bastion
if needed (about a minute), writes a login token to `~/.pgpass`, copies it to
the clipboard and then shows:

```
==> Tunnel open: localhost:5433 -> ...rds.amazonaws.com:5432 (Ctrl+C to close)
```

Leave that Terminal window open while you work. Press **Ctrl+C** to close
the tunnel. Use `dev` instead of `demo` for the dev stage (it is rebuilt
every night, so it may be empty).

Quick check in a second Terminal window:

```bash
psql "host=localhost port=5433 dbname=konnex user=konnex_reader sslmode=require" -c "select count(*) from konnex.customer"
```

It should print 2500.

## 5a. DataGrip or IntelliJ IDEA Ultimate

1. **File > New > Data Source > PostgreSQL** (in IntelliJ, open the
   **Database** tool window first: View > Tool Windows > Database, then **+**).
2. **Name:** `Konnex demo (read only)`
3. **Host:** `localhost` **Port:** `5433`
4. **Authentication:** `pgpass` (the script keeps `~/.pgpass` fresh, so you
   never type a password).
5. **User:** `konnex_reader` **Database:** `konnex`
6. **SSH/SSL** tab: tick **Use SSL**, **Mode:** `require`.
7. **Options** tab: tick **Read-only** (the database already refuses writes;
   this stops the IDE offering them).
8. If DataGrip offers to download the driver, accept. Click **Test
   Connection**, then **OK**.
9. In the **Schemas** tab of the data source, tick `konnex` and `analytics`.

Do not use the IDE's own SSH tunnel or AWS IAM options: the script does both
jobs, and an IDE-made IAM token would be signed for `localhost`, which RDS
rejects.

If **Authentication: pgpass** is not offered in your version, choose
**User & Password**, set **Save** to **Never**, and paste the token from the
clipboard when asked. Get a fresh one with
`scripts/db-connect.sh demo token`.

## 5b. VS Code

1. Install the **PostgreSQL** extension published by **Microsoft**
   (Extensions view, search "PostgreSQL", id `ms-ossdata.vscode-pgsql`).
2. Open the PostgreSQL view in the sidebar, then **Add Connection**
   (the **+**).
3. **Server name:** `localhost` **Port:** `5433`
4. **Authentication type:** Password. **User name:** `konnex_reader`
5. **Password:** paste the token from the clipboard. Leave **Save password**
   off (it expires in 15 minutes anyway).
6. **Database name:** `konnex`
7. Under **Advanced**, set **SSL mode** to `require`.
8. **Connect**.

A token is only needed to log in: a connection that is already open keeps
working. When VS Code asks for the password again, run this in a free
Terminal window and paste:

```bash
cd ~/code/konnex && scripts/db-connect.sh demo token
```

## Where things are

| Schema | What is in it |
| --- | --- |
| `konnex` | Catalogue (`product`, `variant`, `brand`, `category`, `price` and `current_price`, `promotion`), stock (`stock_level`, `stock_movement`, `available_stock`), customers (`customer`, `address`, `consent` and the `current_consent` view, `customer_metrics`, `segment`, `crm_note`, `crm_case`), orders (`orders`, `order_line`, `payment`, `shipment`, `order_return`, `basket`), marketing (`campaign`, `campaign_send`, `discount_code`, `signup`), channels and partners, integration (`event_outbox`, `external_ref`, `integration_issue`), and `product_event` (GA4-shaped events) |
| `analytics` | Reporting views: `product_sales`, `product_funnel`, `revenue_by_channel_month`, `campaign_performance`, `segment_summary`, `returns_by_size`, `stock_cover` |

Email and SMS content lives in Klaviyo and Twilio; what the database holds
is who was sent what and when (`campaign_send`, `signup`), plus consent.

Queries stop after 60 seconds, to protect the micro instance.

## Troubleshooting

| You see | Do this |
| --- | --- |
| `Not signed in to AWS` | `aws login --region eu-west-2` |
| `has no DbHost/BastionInstanceId outputs yet` | The database access change has not been deployed to that stage yet. |
| `Could not open the tunnel` right after the bastion started | Run the script again: sshd can take a minute on first boot. |
| `bind: Address already in use` | Something else uses port 5433. Run `KONNEX_DB_PORT=5434 scripts/db-connect.sh demo` and use 5434 in the IDE. |
| `password authentication failed for user "konnex_reader"` | The token expired. In DataGrip with pgpass, reconnect. Elsewhere paste a fresh one (`scripts/db-connect.sh demo token`). |
| `PAM authentication failed` | Same as above, or the token was made for another stage. |
| `cannot execute INSERT in a read-only transaction` | Working as intended: this login is read only. |
| `REMOTE HOST IDENTIFICATION HAS CHANGED` | Should not happen (keys are stored per instance ID). Delete `~/.konnex/ssh/known_hosts` and retry. |

## Giving someone else access

Create an IAM user for them and attach the managed policy
`konnex-demo-db-reader` (and `SignInLocalDevelopmentAccess` so `aws login`
works). It lets them start the bastion, open the tunnel to port 22 only, and
log in as `konnex_reader`, nothing else.
