// Builds the Konnex Google Tag Manager container as a GTM export file
// (exportFormatVersion 2), so the whole tag setup lives in the repo and is
// reviewed like code. `npm run gtm:export -w apps/web` writes it to
// apps/web/gtm/konnex-container.json; container.test.ts fails if the
// committed file drifts from this builder. Import it in GTM with
// Admin > Import container (see docs/tag-management.md).
//
// Design (ADR 0012):
// - Tag IDs come from the dataLayer (`kx`, pushed in <head> from NEXT_PUBLIC_
//   variables), not GTM constants, so one container serves every stage.
//   A vendor with no ID is blocked by a blocking trigger.
// - GA4 uses Google's own tags, which honour Consent Mode v2 natively.
// - Meta, TikTok and Klaviyo are Custom HTML tags. They need ad_storage
//   (GTM additional consent check) AND fire only from kx_consent /
//   marketing-gated triggers, so nothing loads before the shopper agrees.
// - Browser events carry event_id so a later server-side Conversions API
//   feed can be de-duplicated against them.

type Param = { type: string; key?: string; value?: string; list?: Param[]; map?: Param[] };
type Tag = Record<string, unknown> & { name: string; tagId: string };
type Trigger = Record<string, unknown> & { name: string; triggerId: string };
type Variable = Record<string, unknown> & { name: string; variableId: string };

/** GA4 recommended events the storefront pushes (lib/analytics.ts). */
export const GA4_EVENTS = [
  "view_item_list",
  "select_item",
  "view_item",
  "add_to_cart",
  "remove_from_cart",
  "view_cart",
  "begin_checkout",
  "add_shipping_info",
  "add_payment_info",
  "purchase",
  "sign_up",
] as const;

export const META_EVENTS: Record<string, string> = {
  view_item: "ViewContent",
  add_to_cart: "AddToCart",
  begin_checkout: "InitiateCheckout",
  add_payment_info: "AddPaymentInfo",
  purchase: "Purchase",
  sign_up: "CompleteRegistration",
};

export const TIKTOK_EVENTS: Record<string, string> = {
  view_item: "ViewContent",
  add_to_cart: "AddToCart",
  begin_checkout: "InitiateCheckout",
  add_payment_info: "AddPaymentInfo",
  purchase: "CompletePayment",
  sign_up: "CompleteRegistration",
};

/** Klaviyo onsite metrics. Placed Order comes from the server (phase 4), not the browser. */
export const KLAVIYO_EVENTS: Record<string, string> = {
  view_item: "Viewed Product",
  add_to_cart: "Added to Cart",
  begin_checkout: "Started Checkout",
};

// GTM's fixed ids for built-in triggers.
const INITIALIZATION_ALL_PAGES = "2147479573";

const t = (key: string, value: string): Param => ({ type: "TEMPLATE", key, value });
const bool = (key: string, value: boolean): Param => ({ type: "BOOLEAN", key, value: String(value) });
const cond = (type: "EQUALS" | "MATCH_REGEX", arg0: string, arg1: string) => ({ type, parameter: [t("arg0", arg0), t("arg1", arg1)] });
const regexOf = (names: readonly string[]) => `^(${names.join("|")})$`;
const html = (code: string): Param[] => [t("html", code.trim()), bool("supportDocumentWrite", false)];
const needsAdStorage = { consentStatus: "NEEDED", consentType: { type: "LIST", list: [{ type: "TEMPLATE", value: "ad_storage" }] } };
const notSet = { consentStatus: "NOT_SET" };

// ---------- Variables ----------
const dlvSpecs: [string, string][] = [
  ["DLV - kx.ga4_id", "kx.ga4_id"],
  ["DLV - kx.meta_pixel_id", "kx.meta_pixel_id"],
  ["DLV - kx.tiktok_pixel_id", "kx.tiktok_pixel_id"],
  ["DLV - kx.klaviyo_public_key", "kx.klaviyo_public_key"],
  ["DLV - kx.stage", "kx.stage"],
  ["DLV - consent.marketing", "consent.marketing"],
  ["DLV - consent.analytics", "consent.analytics"],
  ["DLV - ecommerce", "ecommerce"],
  ["DLV - event_id", "event_id"],
  ["DLV - user.email", "user.email"],
  ["DLV - method", "method"],
];

function lookup(name: string, map: Record<string, string>): Omit<Variable, "variableId"> {
  return {
    name,
    type: "smm",
    parameter: [
      bool("setDefaultValue", true),
      t("defaultValue", ""),
      t("input", "{{Event}}"),
      { type: "LIST", key: "map", list: Object.entries(map).map(([k, v]) => ({ type: "MAP", map: [t("key", k), t("value", v)] })) },
    ],
  };
}

// ---------- Custom HTML ----------
// GTM swaps {{Variable}} references for the live values (objects stay objects).
const ITEMS_JS = `
  var e = {{DLV - ecommerce}} || {};
  var items = e.items || [];
  var ids = [], contents = [], qty = 0;
  for (var i = 0; i < items.length; i++) {
    ids.push(items[i].item_id);
    contents.push({ id: items[i].item_id, quantity: items[i].quantity || 1, item_price: items[i].price });
    qty += items[i].quantity || 1;
  }
  var value = typeof e.value === 'number' ? e.value : (items[0] ? items[0].price * (items[0].quantity || 1) : undefined);`;

const META_BASE = `
<script>
(function () {
  var id = {{DLV - kx.meta_pixel_id}};
  if (!id) return;
  !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
  n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
  n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
  t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
  document,'script','https://connect.facebook.net/en_US/fbevents.js');
  var email = {{DLV - user.email}};
  // Advanced matching: the pixel hashes the email in the browser before sending.
  fbq('init', id, email ? { em: email } : {});
  fbq('track', 'PageView');
})();
</script>`;

const META_EVENT = `
<script>
(function () {
  if (!window.fbq) return;
  var name = {{Meta event name}};
  if (!name) return;
  ${ITEMS_JS}
  var data = { currency: e.currency || 'GBP' };
  if (ids.length) { data.content_ids = ids; data.contents = contents; data.content_type = 'product'; data.num_items = qty; }
  if (value !== undefined) data.value = value;
  if (e.transaction_id) data.order_id = e.transaction_id;
  fbq('track', name, data, { eventID: {{DLV - event_id}} });
})();
</script>`;

const META_PAGEVIEW = `
<script>
if (window.fbq) fbq('track', 'PageView');
</script>`;

const META_IDENTIFY = `
<script>
(function () {
  var id = {{DLV - kx.meta_pixel_id}}, email = {{DLV - user.email}};
  if (window.fbq && id && email) fbq('init', id, { em: email });
})();
</script>`;

const TIKTOK_BASE = `
<script>
(function () {
  var id = {{DLV - kx.tiktok_pixel_id}};
  if (!id) return;
  !function (w, d, t) {
    w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript",o.async=!0,o.src=r+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};
    ttq.load(id);
    ttq.page();
  }(window, document, 'ttq');
})();
</script>`;

const TIKTOK_EVENT = `
<script>
(function () {
  if (!window.ttq) return;
  var name = {{TikTok event name}};
  if (!name) return;
  ${ITEMS_JS}
  var data = { currency: e.currency || 'GBP', content_type: 'product' };
  if (contents.length) data.contents = contents.map(function (c) { return { content_id: c.id, quantity: c.quantity, price: c.item_price }; });
  if (value !== undefined) data.value = value;
  ttq.track(name, data, { event_id: {{DLV - event_id}} });
})();
</script>`;

const TIKTOK_PAGEVIEW = `
<script>
if (window.ttq) ttq.page();
</script>`;

const KLAVIYO_BASE = `
<script>
(function () {
  var key = {{DLV - kx.klaviyo_public_key}};
  if (!key) return;
  // Queue calls until klaviyo.js loads and drains window._klOnsite.
  window._klOnsite = window._klOnsite || [];
  window.klaviyo = window.klaviyo || { push: function (a) { window._klOnsite.push(a); } };
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://static.klaviyo.com/onsite/js/' + encodeURIComponent(key) + '/klaviyo.js?company_id=' + encodeURIComponent(key);
  document.head.appendChild(s);
  var email = {{DLV - user.email}};
  if (email) window.klaviyo.push(['identify', { email: email }]);
})();
</script>`;

const KLAVIYO_IDENTIFY = `
<script>
(function () {
  var email = {{DLV - user.email}};
  if (window.klaviyo && email) window.klaviyo.push(['identify', { email: email }]);
})();
</script>`;

const KLAVIYO_EVENT = `
<script>
(function () {
  if (!window.klaviyo) return;
  var name = {{Klaviyo event name}};
  if (!name) return;
  var e = {{DLV - ecommerce}} || {};
  var items = e.items || [];
  var lines = items.map(function (i) {
    return { ProductID: i.item_group_id, SKU: i.item_id, ProductName: i.item_name, Brand: i.item_brand,
      Categories: i.item_category ? [i.item_category] : [], Variant: i.item_variant, Quantity: i.quantity, ItemPrice: i.price };
  });
  var data;
  if (name === 'Viewed Product' && lines[0]) {
    data = lines[0];
    data.Price = lines[0].ItemPrice;
    data.URL = location.href;
  } else {
    data = { $value: e.value, Currency: e.currency || 'GBP', ItemNames: lines.map(function (l) { return l.ProductName; }), Items: lines,
      CheckoutURL: location.origin + '/checkout', $event_id: {{DLV - event_id}} };
    if (name === 'Added to Cart' && lines[0]) { data.AddedItemProductName = lines[0].ProductName; data.AddedItemSKU = lines[0].SKU; data.AddedItemPrice = lines[0].ItemPrice; }
  }
  window.klaviyo.push(['track', name, data]);
})();
</script>`;

/** The container, with ids assigned in a stable order. */
export function buildContainer() {
  const variables: Variable[] = [
    ...dlvSpecs.map(([name, key]) => ({
      name,
      type: "v",
      parameter: [{ type: "INTEGER", key: "dataLayerVersion", value: "2" }, bool("setDefaultValue", true), t("defaultValue", ""), t("name", key)],
    })),
    lookup("Meta event name", META_EVENTS),
    lookup("TikTok event name", TIKTOK_EVENTS),
    lookup("Klaviyo event name", KLAVIYO_EVENTS),
  ].map((v, i) => ({ ...v, variableId: String(i + 1) }) as Variable);

  const marketingOn = cond("EQUALS", "{{DLV - consent.marketing}}", "true");
  const customEvent = (name: string, regex: string, filter: unknown[] = []): Omit<Trigger, "triggerId"> => ({
    name,
    type: "CUSTOM_EVENT",
    customEventFilter: [cond("MATCH_REGEX", "{{_event}}", regex)],
    ...(filter.length ? { filter } : {}),
  });
  const triggerList: Omit<Trigger, "triggerId">[] = [
    customEvent("KX - Marketing consent granted", "^kx_consent$", [marketingOn]),
    customEvent("KX - GA4 events", regexOf(GA4_EVENTS)),
    customEvent("KX - Meta events (marketing)", regexOf(Object.keys(META_EVENTS)), [marketingOn]),
    customEvent("KX - TikTok events (marketing)", regexOf(Object.keys(TIKTOK_EVENTS)), [marketingOn]),
    customEvent("KX - Klaviyo events (marketing)", regexOf(Object.keys(KLAVIYO_EVENTS)), [marketingOn]),
    customEvent("KX - Identify (marketing)", "^kx_identify$", [marketingOn]),
    { name: "KX - Route change (marketing)", type: "HISTORY_CHANGE", filter: [marketingOn] },
    customEvent("KX - Block: no GA4 ID", ".*", [cond("EQUALS", "{{DLV - kx.ga4_id}}", "")]),
    customEvent("KX - Block: no Meta ID", ".*", [cond("EQUALS", "{{DLV - kx.meta_pixel_id}}", "")]),
    customEvent("KX - Block: no TikTok ID", ".*", [cond("EQUALS", "{{DLV - kx.tiktok_pixel_id}}", "")]),
    customEvent("KX - Block: no Klaviyo key", ".*", [cond("EQUALS", "{{DLV - kx.klaviyo_public_key}}", "")]),
  ];
  const triggers = triggerList.map((tr, i) => ({ ...tr, triggerId: String(i + 1) }) as Trigger);
  const tid = (name: string) => {
    const found = triggers.find((x) => x.name === name);
    if (!found) throw new Error(`no trigger ${name}`);
    return found.triggerId;
  };

  type TagSpec = { name: string; type: string; parameter: Param[]; fire: string[]; block: string[]; once?: boolean; setup?: string; consent?: object };
  const specs: TagSpec[] = [
    {
      name: "GA4 - Google tag",
      type: "googtag",
      parameter: [
        t("tagId", "{{DLV - kx.ga4_id}}"),
        { type: "LIST", key: "configSettingsTable", list: [{ type: "MAP", map: [t("parameter", "konnex_stage"), t("parameterValue", "{{DLV - kx.stage}}")] }] },
      ],
      fire: [INITIALIZATION_ALL_PAGES],
      block: [tid("KX - Block: no GA4 ID")],
      once: true,
    },
    {
      name: "GA4 - Ecommerce and key events",
      type: "gaawe",
      parameter: [
        t("eventName", "{{Event}}"),
        t("measurementIdOverride", "{{DLV - kx.ga4_id}}"),
        bool("sendEcommerceData", true),
        t("getEcommerceDataFrom", "dataLayer"),
        { type: "LIST", key: "eventSettingsTable", list: [{ type: "MAP", map: [t("parameter", "method"), t("parameterValue", "{{DLV - method}}")] }] },
      ],
      fire: [tid("KX - GA4 events")],
      block: [tid("KX - Block: no GA4 ID")],
    },
    { name: "Meta - Pixel base", type: "html", parameter: html(META_BASE), fire: [tid("KX - Marketing consent granted")], block: [tid("KX - Block: no Meta ID")], once: true, consent: needsAdStorage },
    { name: "Meta - Standard events", type: "html", parameter: html(META_EVENT), fire: [tid("KX - Meta events (marketing)")], block: [tid("KX - Block: no Meta ID")], setup: "Meta - Pixel base", consent: needsAdStorage },
    { name: "Meta - Route change PageView", type: "html", parameter: html(META_PAGEVIEW), fire: [tid("KX - Route change (marketing)")], block: [tid("KX - Block: no Meta ID")], setup: "Meta - Pixel base", consent: needsAdStorage },
    { name: "Meta - Advanced matching", type: "html", parameter: html(META_IDENTIFY), fire: [tid("KX - Identify (marketing)")], block: [tid("KX - Block: no Meta ID")], setup: "Meta - Pixel base", consent: needsAdStorage },
    { name: "TikTok - Pixel base", type: "html", parameter: html(TIKTOK_BASE), fire: [tid("KX - Marketing consent granted")], block: [tid("KX - Block: no TikTok ID")], once: true, consent: needsAdStorage },
    { name: "TikTok - Standard events", type: "html", parameter: html(TIKTOK_EVENT), fire: [tid("KX - TikTok events (marketing)")], block: [tid("KX - Block: no TikTok ID")], setup: "TikTok - Pixel base", consent: needsAdStorage },
    { name: "TikTok - Route change page", type: "html", parameter: html(TIKTOK_PAGEVIEW), fire: [tid("KX - Route change (marketing)")], block: [tid("KX - Block: no TikTok ID")], setup: "TikTok - Pixel base", consent: needsAdStorage },
    { name: "Klaviyo - Onsite base", type: "html", parameter: html(KLAVIYO_BASE), fire: [tid("KX - Marketing consent granted")], block: [tid("KX - Block: no Klaviyo key")], once: true, consent: needsAdStorage },
    { name: "Klaviyo - Identify", type: "html", parameter: html(KLAVIYO_IDENTIFY), fire: [tid("KX - Identify (marketing)")], block: [tid("KX - Block: no Klaviyo key")], setup: "Klaviyo - Onsite base", consent: needsAdStorage },
    { name: "Klaviyo - Onsite events", type: "html", parameter: html(KLAVIYO_EVENT), fire: [tid("KX - Klaviyo events (marketing)")], block: [tid("KX - Block: no Klaviyo key")], setup: "Klaviyo - Onsite base", consent: needsAdStorage },
  ];

  const tags: Tag[] = specs.map((s, i) => ({
    tagId: String(i + 1),
    name: s.name,
    type: s.type,
    parameter: s.parameter,
    firingTriggerId: s.fire,
    blockingTriggerId: s.block,
    tagFiringOption: s.once ? "ONCE_PER_LOAD" : "ONCE_PER_EVENT",
    ...(s.setup ? { setupTag: [{ tagName: s.setup, stopOnSetupFailure: true }] } : {}),
    monitoringMetadata: { type: "MAP" },
    consentSettings: s.consent ?? notSet,
  }));

  return {
    exportFormatVersion: 2,
    exportTime: "2026-12-21 00:00:00",
    containerVersion: {
      containerVersionId: "0",
      name: "Konnex storefront tags",
      description: "Generated from apps/web/src/lib/gtm/container.ts. GA4, Meta Pixel, TikTok Pixel and Klaviyo onsite, driven by the Konnex dataLayer and Consent Mode v2.",
      container: { name: "konnex.co.uk", publicId: "GTM-XXXXXXX", usageContext: ["WEB"] },
      tag: tags,
      trigger: triggers,
      variable: variables,
      builtInVariable: [
        { type: "EVENT", name: "Event" },
        { type: "PAGE_URL", name: "Page URL" },
        { type: "PAGE_PATH", name: "Page Path" },
        { type: "HISTORY_SOURCE", name: "History Source" },
      ],
    },
  };
}

export function containerJson(): string {
  return JSON.stringify(buildContainer(), null, 2) + "\n";
}
