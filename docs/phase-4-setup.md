# Phase 4 setup: Klaviyo, Twilio and Salesforce

Phase 4 connects Konnex to its marketing and CRM vendors (ADR 0010):
Klaviyo for marketing email and the welcome flow, Twilio for SMS, and
Salesforce Developer Edition as the CRM. Everything already runs locally
and in CI against stand-in vendor servers, so none of this is needed to
build or test. Do these steps when you want the real vendors, after the
phase 0 and phase 3 setup.

**The gate:** a new customer reaches Salesforce and Klaviyo with the same
customer id (`customer_ref` from PostgreSQL). Step 6 checks it.

## Try it first with no accounts

```bash
npm run dev:fakes -w services/api     # API on :4000 with fake Salesforce, Klaviyo and Twilio on :4100
npm run dev -w apps/web               # storefront on :3000 (second terminal)
```

Check out with the marketing box ticked, then open
`http://localhost:4000/_local/vendors`. The new Contact
(`Konnex_Customer_Id__c`) and Klaviyo profile (`external_id`) carry the same
id. To act as a Salesforce agent opting that customer out of email:

```bash
curl -X POST localhost:4000/_local/salesforce/contact/<customer_ref> \
  -H 'content-type: application/json' -d '{"HasOptedOutOfEmail": true}'
```

PostgreSQL records it first, with source `salesforce`. Klaviyo is then
unsubscribed, and nothing is echoed back to Salesforce.

## What you'll sign up for

| Vendor | Plan | Cost | Limits that matter |
| --- | --- | --- | --- |
| Salesforce | Developer Edition | Free, no expiry | About 5 MB of data storage (around 2,500 Contacts), 15,000 API calls a day, 5 Change Data Capture entities (Konnex uses 2), 10,000 delivered change events a day shared by Event Relay and any other subscriber, 2 full user licences, no sandboxes. Event Relay is supported in Developer Edition. An org can be deactivated after long inactivity, so sign in now and then |
| Klaviyo | Free | Free, no expiry | 250 active profiles, 500 email sends a month, US$5 of SMS a month (unused here, Twilio sends SMS). Over 250 profiles, Klaviyo stops all sends until you are back under, so the backfill is capped at 100 to leave room for demo sign-ups. Klaviyo branding on emails and forms; email support for the first 60 days only |
| Twilio | Trial | Free trial credit | Sends only to numbers you have verified, and adds a trial prefix to messages |

## 1. Salesforce Developer Edition

1. Sign up at [developer.salesforce.com/signup](https://developer.salesforce.com/signup).
   Note your My Domain URL, which looks like
   `https://<something>-dev-ed.develop.my.salesforce.com`.
2. Install the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli),
   then deploy the Konnex metadata (Contact fields, the integration
   permission set and the CDC channel):
   ```bash
   sf org login web --alias konnex --instance-url https://<your-domain>.my.salesforce.com
   sf project deploy start --source-dir salesforce/force-app --target-org konnex
   ```
3. **Integration user.** In Setup > Users, create a user (the
   "Salesforce Integration" licence if your org offers it, otherwise a
   standard user). Assign the **Konnex Integration** permission set. Copy
   the user's 18-character Id (starts `005`).
4. **External Client App** (Setup > External Client App Manager > New):
   - Enable OAuth. Callback URL `https://localhost` (unused). Scope: *Manage user data via APIs (api)*.
   - Enable **Client Credentials Flow** and set the run-as user to the integration user.
   - After saving, copy the **Consumer Key** and **Consumer Secret**.
5. **Change Data Capture.** The deployed `Konnex_Relay__chn` channel
   already holds `ContactChangeEvent` and `CaseChangeEvent`. Check
   Setup > Change Data Capture shows Contact and Case selected.
6. **Event Relay to AWS.** Follow Salesforce's guide
   [Relay events to Amazon EventBridge](https://developer.salesforce.com/docs/platform/event-relay/overview):
   - Create a **named credential** for Amazon EventBridge with your AWS
     account id and the region in capitals, `EU-WEST-2` (London is a
     default AWS region, so it is supported). The account and region can't
     be changed once a relay uses it, so check them first.
   - Setup > Event Relays > New: channel `Konnex_Relay__chn`, that named
     credential. It starts stopped.
   - In the AWS console, go to **EventBridge > Partner event sources**.
     Select the new `aws.partner/salesforce.com/...` source and choose
     **Associate with event bus**. Copy the bus name.
   - In GitHub, add the repository variable `SALESFORCE_EVENT_BUS_DEMO` (or
     `_DEV`) set to that name. The next deploy adds the rule to
     CrmInbound, with a dead-letter queue and an alarm.
   - Back in Salesforce, **start** the relay.
   - If changes stop arriving, check the relay's state in Setup > Event
     Relays. A relay in error stops without telling anyone, and Salesforce
     records why in `EventRelayFeedback`.

## 2. Klaviyo

1. Create a free account at [klaviyo.com/uk](https://www.klaviyo.com/uk).
   When asked for a platform, choose a custom or other integration (not
   Shopify). Klaviyo won't send from a free mailbox such as Gmail, so set
   up a branded sending domain on `konnex.co.uk` (Settings > Domains), which
   adds DNS records at your registrar. Turn on two-step authentication,
   because flow webhooks need it. Keep it to test profiles.
2. **Lists** (Audience > Lists & segments). Create three, all with
   double opt-in: *Konnex welcome* (pop-up), *Konnex offers* (hero form)
   and *Konnex customers* (checkout consent). Copy each list id.
3. **Keys** (Settings > API keys):
   - The **public key** (site id).
   - A **private key** named `konnex-sync` with these scopes: Profiles
     (read/write), Events (write), Subscriptions (write), Lists (read) and
     Data privacy (write).
4. **Welcome flow.** First send one test event so the metric exists (any
   confirmed email sign-up does it once the keys are in). Then go to
   Flows > Create flow > trigger metric **Konnex Welcome Code Issued**:
   - Flow filter: *Placed Order zero times since starting this flow*, so it
     stops once they buy.
   - Email 1 straight away with the code (`{{ event.code }}`, expires
     `{{ event.expires_at }}`). Email 2 after 3 days, a reminder. Email 3
     after 7 days, last chance.
5. **Unsubscribe webhook.** Create a flow triggered by *Unsubscribed from
   Email Marketing*, with a **webhook** action:
   - URL: `https://<ApiUrl>/webhooks/klaviyo`
   - Header: `x-konnex-webhook-secret: <a long random string>`
   - Body:
     `{"email": "{{ person.email }}", "external_id": "{{ person.external_id }}", "event": "Unsubscribed from Email Marketing"}`
   - If the trigger isn't listed yet, subscribe and then unsubscribe one
     test profile so the metric exists. Klaviyo doesn't document flow
     webhooks as a paid-only feature. If your plan doesn't offer them,
     unsubscribes stay in Klaviyo (still honoured there) and don't reach
     Salesforce.
6. The phase 3 double opt-in webhook to `/signup/confirm` uses the same
   secret.

## 3. Twilio

1. Create a trial account at [twilio.com](https://www.twilio.com/try-twilio)
   and verify your own mobile.
2. **Verify** > Services > Create: copy the Service SID (`VA...`).
3. **Messaging** > Services > Create: add a sender (a trial number), then:
   - Under *Integration*, choose **Send a webhook** with request URL
     `https://<ApiUrl>/webhooks/twilio`.
   - Keep **Advanced Opt-Out** on, so Twilio handles STOP and START itself
     and tags the webhook with `OptOutType`.
   - Copy the Messaging Service SID (`MG...`).
4. Copy the Account SID and Auth Token from the console home page.

## 4. Store the keys

Each key is a SecureString parameter under `/konnex/<stage>/`, named after
its environment variable. The functions read them at cold start, and any
key that is missing leaves that vendor as a labelled stub. From CloudShell:

```bash
p() { aws ssm put-parameter --type SecureString --overwrite --name "/konnex/demo/$1" --value "$2"; }
p SALESFORCE_LOGIN_URL https://<your-domain>.my.salesforce.com
p SALESFORCE_CLIENT_ID <consumer key>
p SALESFORCE_CLIENT_SECRET <consumer secret>
p SALESFORCE_INTEGRATION_USER_ID 005...
p KLAVIYO_PUBLIC_KEY <site id>
p KLAVIYO_PRIVATE_KEY pk_...
p KLAVIYO_WELCOME_LIST_ID <id>
p KLAVIYO_OFFERS_LIST_ID <id>
p KLAVIYO_CUSTOMERS_LIST_ID <id>
p KLAVIYO_WEBHOOK_SECRET <random string>
p TWILIO_ACCOUNT_SID AC...
p TWILIO_AUTH_TOKEN <token>
p TWILIO_VERIFY_SERVICE_SID VA...
p TWILIO_MESSAGING_SERVICE_SID MG...
p TWILIO_WEBHOOK_URL https://<ApiUrl>/webhooks/twilio
```

`<ApiUrl>` is the `ApiUrl` stack output. For local runs against the real
vendors, put the same names in `services/api/.env.local`. To start fresh
containers with the new keys, redeploy or wait for the next cold start.

## 5. Load existing customers (optional)

New customers sync on their own. To load the most valuable of the 2,500
seed customers (13 Salesforce calls for all of them, but storage is the
limit), run:

```bash
fn=$(aws lambda list-functions --query "Functions[?contains(FunctionName,'demo-App-ApiReconcile')].FunctionName" --output text)
aws lambda invoke --function-name "$fn" --cli-binary-format raw-in-base64-out \
  --payload '{"kind":"backfill","system":"salesforce","limit":1000}' /dev/stdout
aws lambda invoke --function-name "$fn" --cli-binary-format raw-in-base64-out \
  --payload '{"kind":"backfill","system":"klaviyo","limit":100}' /dev/stdout
```

The Klaviyo backfill creates profiles only. It never subscribes anyone,
because consent to Konnex isn't consent to a new list.

## 6. Check the gate

1. On the storefront, check out with your own verified email and tick the
   marketing box.
2. Then run:
   ```bash
   npm run gate:crm -w services/api -- you@yourdomain.co.uk
   ```
   It prints the Salesforce Contact and the Klaviyo profile, and **PASS**
   when both carry the same `customer_ref`.
3. To see the round trip, tick *Email Opt Out* on that Contact in
   Salesforce. Within seconds, the Konnex consent history shows source
   `salesforce` and the Klaviyo profile is unsubscribed.

## What runs, and when

| Piece | Trigger | Does |
| --- | --- | --- |
| Notify | Event table stream (out) | Order email; Salesforce and Klaviyo upserts; Klaviyo `Placed Order` and `Konnex Welcome Code Issued`; welcome reminder SMS |
| CrmInbound | EventBridge rule on the Salesforce partner bus | Contact consent and Case changes to the event table |
| Data worker | Event table stream (in), hourly | Applies inbound changes to PostgreSQL; queues day-5 SMS reminders (09:00 to 20:00 UK time) |
| Reconcile | 02:30 UTC nightly, or by hand | Logs drift to `integration_issue`; backfill on request |
| Edge API | `/webhooks/klaviyo`, `/webhooks/twilio` | Unsubscribes and STOP replies to the event table |

Open issues: `SELECT * FROM konnex.integration_issue WHERE resolved_at IS NULL`.
A successful sync closes `sync_failed` and `missing_remote` issues for that
customer on its own.
