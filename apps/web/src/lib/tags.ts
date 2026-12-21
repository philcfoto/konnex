// Tag IDs for the browser tags that Google Tag Manager runs (ADR 0011).
// They come from NEXT_PUBLIC_ environment variables, so each stage (local,
// dev, demo) points the same GTM container at its own GA4 property, pixels
// and Klaviyo account. The layout pushes them into the dataLayer as `kx`
// before GTM loads; the container reads them with data layer variables and
// skips any vendor whose ID is empty.

export type TagConfig = {
  gtm_id: string;
  ga4_id: string;
  meta_pixel_id: string;
  tiktok_pixel_id: string;
  klaviyo_public_key: string;
  stage: string;
};

/** Vendors that the container can fan the dataLayer out to. */
export const VENDORS = [
  { key: "ga4_id", name: "GA4", needs: "analytics" },
  { key: "meta_pixel_id", name: "Meta", needs: "marketing" },
  { key: "tiktok_pixel_id", name: "TikTok", needs: "marketing" },
  { key: "klaviyo_public_key", name: "Klaviyo", needs: "marketing" },
] as const;

const clean = (v: string | undefined, re: RegExp) => {
  const s = (v ?? "").trim();
  return re.test(s) ? s : "";
};

// NEXT_PUBLIC_ values are inlined at build time, so they must be read with
// literal property names.
export const TAGS: TagConfig = {
  gtm_id: clean(process.env.NEXT_PUBLIC_GTM_ID, /^GTM-[A-Z0-9]+$/),
  ga4_id: clean(process.env.NEXT_PUBLIC_GA4_ID, /^G-[A-Z0-9]+$/),
  meta_pixel_id: clean(process.env.NEXT_PUBLIC_META_PIXEL_ID, /^\d{6,20}$/),
  tiktok_pixel_id: clean(process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID, /^[A-Z0-9]{10,30}$/),
  klaviyo_public_key: clean(process.env.NEXT_PUBLIC_KLAVIYO_PUBLIC_KEY, /^[A-Za-z0-9]{6}$/),
  stage: clean(process.env.NEXT_PUBLIC_STAGE, /^[a-z0-9-]{1,20}$/) || "local",
};

/** Which tags are live, for the health route and the architect view. */
export function tagStatus(cfg: TagConfig = TAGS): Record<string, "on" | "off"> {
  const out: Record<string, "on" | "off"> = { GTM: cfg.gtm_id ? "on" : "off" };
  for (const v of VENDORS) out[v.name] = cfg.gtm_id && cfg[v.key] ? "on" : "off";
  return out;
}
