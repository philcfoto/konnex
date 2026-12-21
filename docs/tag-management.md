# Tag management: turning on GA4, Meta, TikTok and Klaviyo through GTM

The storefront already pushes every GA4 ecommerce event to the `dataLayer`
under Consent Mode v2. This guide switches the tags on for a stage (dev or
demo). Design and trade-offs: [ADR 0011](adr/0011-tag-management-with-gtm.md).

What fires, once the shopper accepts the matching consent:

| dataLayer event | GA4 (analytics) | Meta Pixel (marketing) | TikTok Pixel (marketing) | Klaviyo onsite (marketing) |
| --- | --- | --- | --- | --- |
| page load / route change | page_view (enhanced measurement) | PageView | page | Active on Site |
| view_item_list, select_item, remove_from_cart, view_cart, add_shipping_info | yes | | | |
| view_item | yes | ViewContent | ViewContent | Viewed Product |
| add_to_cart | yes | AddToCart | AddToCart | Added to Cart |
| begin_checkout | yes | InitiateCheckout | InitiateCheckout | Started Checkout |
| add_payment_info | yes | AddPaymentInfo | AddPaymentInfo | |
| purchase | yes | Purchase | CompletePayment | (Placed Order comes from the server) |
| sign_up | yes | CompleteRegistration | CompleteRegistration | |
| kx_identify (email typed at sign-up or checkout) | never | advanced matching | | identify |

You only need the vendors you want: a tag with no ID simply never fires.

## 1. Create the accounts and copy the IDs

Use demo/test accounts, not a real business's.

| Vendor | Where | ID looks like | Amplify variable |
| --- | --- | --- | --- |
| Google Tag Manager | tagmanager.google.com > Create account, container `konnex.co.uk`, target Web | `GTM-XXXXXXX` | `NEXT_PUBLIC_GTM_ID` |
| GA4 | analytics.google.com > Admin > Create property (UK, GBP) > Web data stream for `https://konnex.co.uk` | `G-XXXXXXXXXX` | `NEXT_PUBLIC_GA4_ID` |
| Meta Pixel | Meta Events Manager > Connect data sources > Web > Meta Pixel | 15–16 digits | `NEXT_PUBLIC_META_PIXEL_ID` |
| TikTok Pixel | TikTok Ads Manager > Tools > Events > Web events > Set up manually | 20 capitals and digits | `NEXT_PUBLIC_TIKTOK_PIXEL_ID` |
| Klaviyo | Settings > Account > API keys > Public API key (site ID) | 6 characters | `NEXT_PUBLIC_KLAVIYO_PUBLIC_KEY` |

The Klaviyo public key is the same value as the API's `KLAVIYO_PUBLIC_KEY`
(phase 4). None of these IDs are secret: they are visible in every page.

In GA4, keep **Enhanced measurement** on, including "Page changes based on
browser history events", so client-side route changes count as page views.
Optionally mark `purchase` and `sign_up` as key events.

## 2. Import the container into GTM

1. GTM > **Admin > Import container**.
2. File: `apps/web/gtm/konnex-container.json` from the repo.
3. Workspace: **Default Workspace**. Option: **Overwrite** for a new
   container (use **Merge > Overwrite conflicting** when updating later).
4. **Confirm**. You get 12 tags, 11 triggers and 14 variables, all prefixed
   by vendor or `KX -`.
5. **Admin > Container settings**: tick **Enable consent overview**. The
   consent overview then shows GA4 using built-in consent and the Meta,
   TikTok and Klaviyo tags requiring `ad_storage`.
6. **Submit > Publish** with a version name such as "Konnex tags v1".

There are no IDs to type in GTM: the tags read them from the `kx` object the
storefront pushes. One container serves every stage.

## 3. Set the Amplify variables and redeploy

1. Amplify console > the `konnex` app > **Settings > Environment variables >
   Add > Bulk input**, and add (leave out vendors you skipped):

   ```
   NEXT_PUBLIC_GTM_ID=GTM-XXXXXXX
   NEXT_PUBLIC_GA4_ID=G-XXXXXXXXXX
   NEXT_PUBLIC_META_PIXEL_ID=000000000000000
   NEXT_PUBLIC_TIKTOK_PIXEL_ID=XXXXXXXXXXXXXXXXXXXX
   NEXT_PUBLIC_KLAVIYO_PUBLIC_KEY=XXXXXX
   NEXT_PUBLIC_STAGE=demo
   ```

2. **Redeploy** the latest build (or merge to `main`). `NEXT_PUBLIC_`
   values are baked in at build time, so a variable change does nothing until
   the next build. `amplify.jsonc` already copies every `NEXT_PUBLIC_`
   variable into `.env.production` for the build.

3. Check: `https://konnex.co.uk/api/health` shows
   `"gtm":"GTM-XXXXXXX"` and `"tags":{"GTM":"on","GA4":"on",...}`. The
   architect view (Integrations > Tags) shows the same.

An ID that does not match its expected format is ignored (treated as unset),
so a typo shows up as `off` in the health check rather than as a broken tag.

## 4. Verify

1. GTM > **Preview**, enter `https://konnex.co.uk`. In Tag Assistant, before
   answering the cookie banner only **GA4 - Google tag** fires (in
   cookieless Consent Mode); no Meta, TikTok or Klaviyo request appears in
   the browser's network tab.
2. **Accept all**: `kx_consent` fires the three pixel base tags. Browse a
   product, add to basket, check out with `4242 4242 4242 4242`; each step
   shows the tags from the table above.
3. GA4 > Admin > **DebugView** shows the ecommerce events with items;
   Reports > Monetisation shows the purchase within a day.
4. Meta Events Manager > **Test events** (or the Meta Pixel Helper
   extension) shows PageView, ViewContent, AddToCart, InitiateCheckout,
   AddPaymentInfo and Purchase, each with an event ID.
5. TikTok Events Manager > **Test events** shows the same funnel.
6. Klaviyo > Profiles: the checkout email's profile shows Active on Site,
   Viewed Product, Added to Cart and Started Checkout.
7. **Cookie settings** in the footer > Manage > analytics only: GA4 keeps
   working, the marketing tags stop on the next page load.

## Changing tags

Edit `apps/web/src/lib/gtm/container.ts`, then:

```
npm run gtm:export -w apps/web   # rewrites apps/web/gtm/konnex-container.json
npm test -w apps/web             # drift, consent and parse checks
```

Open a PR, and after merge re-import the file (step 2, Merge > Overwrite
conflicting) and publish. Changes made only in the GTM UI are lost on the
next import, so make them in code.

## Not covered yet

- Server-side Conversions API (Meta) and Events API (TikTok) from the event
  table. The browser events already carry `event_id` (`purchase-<order>` for
  purchases) for de-duplication when those are added.
- Google Ads conversion tags: add a Google Ads Conversion Tracking tag on the
  `purchase` trigger when an Ads account exists.
