import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consentBootstrap, consentModeUpdate, parseConsent } from "./analytics";
import { tagStatus, type TagConfig } from "./tags";

const cfg: TagConfig = { gtm_id: "GTM-ABC123", ga4_id: "G-XYZ987", meta_pixel_id: "", tiktok_pixel_id: "", klaviyo_public_key: "AbC123", stage: "demo" };

function boot(stored: string | null) {
  const dataLayer: unknown[] = [];
  const window = { dataLayer } as { dataLayer: unknown[] };
  runInNewContext(consentBootstrap(cfg), { window, dataLayer, localStorage: { getItem: () => stored } });
  return dataLayer.map((e) => (typeof e === "object" && e && "length" in e ? Array.from(e as ArrayLike<unknown>) : e));
}

describe("consent", () => {
  it("reads the old single choice and the new split choice", () => {
    expect(parseConsent("granted")).toEqual({ analytics: true, marketing: true });
    expect(parseConsent("denied")).toEqual({ analytics: false, marketing: false });
    expect(parseConsent('{"analytics":true,"marketing":false}')).toEqual({ analytics: true, marketing: false });
    expect(parseConsent("{bad")).toBeNull();
    expect(parseConsent('{"analytics":1}')).toBeNull();
    expect(parseConsent(null)).toBeNull();
  });

  it("maps analytics to analytics_storage and marketing to the ad signals", () => {
    expect(consentModeUpdate({ analytics: true, marketing: false })).toEqual({
      analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
    });
  });

  it("defaults to denied and pushes tag IDs before GTM loads", () => {
    const dl = boot(null);
    expect(dl[0]).toEqual(["consent", "default", expect.objectContaining({ ad_storage: "denied", analytics_storage: "denied" })]);
    expect(dl).toContainEqual({ kx: cfg });
    expect(dl.some((e) => (e as { event?: string }).event === "kx_consent")).toBe(false);
  });

  it("re-applies a returning visitor's choice for Consent Mode and GTM", () => {
    const dl = boot('{"analytics":false,"marketing":true}');
    expect(dl).toContainEqual(["consent", "update", { analytics_storage: "denied", ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" }]);
    expect(dl).toContainEqual({ event: "kx_consent", consent: { analytics: false, marketing: true } });
  });

  it("escapes the tag config inside the inline script", () => {
    expect(consentBootstrap({ ...cfg, stage: "</script>" })).not.toContain("</script>");
  });
});

describe("tag status", () => {
  it("reports a vendor on only when GTM and its ID are both set", () => {
    expect(tagStatus(cfg)).toEqual({ GTM: "on", GA4: "on", Meta: "off", TikTok: "off", Klaviyo: "on" });
    expect(tagStatus({ ...cfg, gtm_id: "" }).GA4).toBe("off");
  });
});
