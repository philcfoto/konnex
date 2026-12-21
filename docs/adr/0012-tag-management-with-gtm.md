# 0012: Browser tags through one GTM container, kept in the repo

**Context.** Konnex needs GA4, the Meta Pixel, the TikTok Pixel and Klaviyo
onsite tracking in the browser, under UK PECR and UK GDPR consent rules.
Hard-coding each vendor's snippet in Next.js would mean a code change and a
redeploy for every tag tweak, and four places to get consent right. A GTM
container edited only in the GTM web UI is easy to change but invisible to
review and impossible to rebuild if the account is lost.

**Decision.** The storefront owns one vendor-neutral GA4-shaped `dataLayer`
(ADR 0007) and loads one Google Tag Manager container. The container is
generated from code (`apps/web/src/lib/gtm/container.ts`) and committed as an
importable export (`apps/web/gtm/konnex-container.json`); a unit test fails if
the two drift.

- **IDs per stage come from the build, not the container.** The layout pushes
  `kx: { ga4_id, meta_pixel_id, tiktok_pixel_id, klaviyo_public_key, stage }`
  from `NEXT_PUBLIC_` variables before GTM loads. The same container serves
  local, dev and demo; a vendor without an ID is blocked by a blocking trigger.
- **Two consent purposes.** Analytics (GA4, `product_event`) and marketing
  (Meta, TikTok, Klaviyo). Consent Mode v2 defaults to denied in an inline
  `<head>` script. GA4 uses Google's own tags, which honour Consent Mode. The
  non-Google tags are Custom HTML that both require `ad_storage` (GTM
  additional consent check) and fire only from triggers gated on the
  `kx_consent` event's `consent.marketing`, so their scripts are never even
  requested without a yes.
- **Identity stays out of GA4.** `kx_identify` (email typed at sign-up or
  checkout, marketing consent only) feeds Klaviyo `identify` and Meta
  advanced matching (hashed by the pixel). No GA4 tag reads `user`.
- **Ready for server-side events.** Every event carries `event_id`
  (`purchase-<order>` for purchases), which the Meta and TikTok tags pass as
  their de-duplication id, so a later Conversions API / Events API feed from
  the event table can send the same events without double counting. Klaviyo
  Placed Order already comes from the server (ADR 0010).

**Consequences.** Tag changes are pull requests: edit the builder, run
`npm run gtm:export -w apps/web`, re-import into GTM (merge, overwrite) and
publish. Changing an ID is an Amplify variable change plus a redeploy,
because `NEXT_PUBLIC_` values are inlined at build time. Custom HTML vendor
snippets are maintained by us rather than by GTM Community Template authors;
the trade-off buys a container that is readable and testable in the repo.
GTM Server-side tagging (a paid Cloud Run or App Engine host) is out of scope
for the demo; the event table is the server-side path instead.
