"use client";
import { useEffect, useState } from "react";
import { ALL, consent, NONE, setConsent, type Consent } from "@/lib/analytics";
import { TAGS } from "@/lib/tags";

/**
 * PECR/UK GDPR: nothing non-essential runs until the shopper chooses.
 * Reject is as prominent as Accept, and analytics and marketing can be
 * chosen separately. The choice updates Consent Mode v2 and tells GTM
 * (kx_consent) which non-Google tags may load.
 */
export function ConsentBanner() {
  const [show, setShow] = useState(false);
  const [manage, setManage] = useState(false);
  const [draft, setDraft] = useState<Consent>(NONE);
  useEffect(() => {
    // localStorage is only readable after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShow(consent() === null);
    const reopen = () => {
      setDraft(consent() ?? NONE);
      setManage(true);
      setShow(true);
    };
    window.addEventListener("kx:consent-open", reopen);
    return () => window.removeEventListener("kx:consent-open", reopen);
  }, []);
  if (!show) return null;
  const choose = (c: Consent) => {
    setConsent(c);
    setShow(false);
    setManage(false);
  };
  return (
    <div className="consent" role="region" aria-label="Cookie choices">
      <p>
        <strong>Cookies and tracking.</strong> Konnex uses analytics (GA4) and marketing tags (Meta, TikTok, Klaviyo) only if you agree.
        {TAGS.gtm_id
          ? " This is a demo store: the tags report to demo accounts, and the architect view shows each event and where it goes."
          : " This is a demo: with no tag container configured nothing leaves your browser, and the architect view shows what would."}
      </p>
      {manage && (
        <fieldset className="consent-prefs">
          <legend>Choose what to allow</legend>
          <label>
            <input type="checkbox" checked disabled /> Essential: basket, checkout and security. Always on.
          </label>
          <label>
            <input type="checkbox" checked={draft.analytics} onChange={(e) => setDraft({ ...draft, analytics: e.target.checked })} /> Analytics: GA4 and
            Konnex&apos;s own product analytics, to see how the shop is used.
          </label>
          <label>
            <input type="checkbox" checked={draft.marketing} onChange={(e) => setDraft({ ...draft, marketing: e.target.checked })} /> Marketing: Meta,
            TikTok and Klaviyo, to measure ads and personalise offers.
          </label>
        </fieldset>
      )}
      <div className="consent-actions">
        <button className="btn ghost" type="button" onClick={() => choose(NONE)}>Reject all</button>
        {manage ? (
          <button className="btn ghost" type="button" onClick={() => choose(draft)}>Save choices</button>
        ) : (
          <button className="btn ghost" type="button" onClick={() => { setDraft(consent() ?? NONE); setManage(true); }}>Manage</button>
        )}
        <button className="btn" type="button" onClick={() => choose(ALL)}>Accept all</button>
      </div>
    </div>
  );
}

export function ConsentLink() {
  return (
    <button className="link" type="button" onClick={() => window.dispatchEvent(new Event("kx:consent-open"))}>
      Cookie settings
    </button>
  );
}
