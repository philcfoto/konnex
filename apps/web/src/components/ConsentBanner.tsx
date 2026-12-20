"use client";
import { useEffect, useState } from "react";
import { consent, setConsent } from "@/lib/analytics";

/**
 * PECR/UK GDPR: nothing non-essential runs until the shopper chooses.
 * Reject is as prominent as Accept. The choice updates Consent Mode v2.
 */
export function ConsentBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // localStorage is only readable after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShow(consent() === null);
    const reopen = () => setShow(true);
    window.addEventListener("kx:consent-open", reopen);
    return () => window.removeEventListener("kx:consent-open", reopen);
  }, []);
  if (!show) return null;
  const choose = (c: "granted" | "denied") => {
    setConsent(c);
    setShow(false);
  };
  return (
    <div className="consent" role="region" aria-label="Cookie choices">
      <p>
        <strong>Cookies and tracking.</strong> Konnex uses analytics and ad tags (GA4, Meta, TikTok) only if you agree. This is a demo: with no
        tag container configured nothing leaves your browser, and the architect view shows what would.
      </p>
      <div className="consent-actions">
        <button className="btn ghost" type="button" onClick={() => choose("denied")}>Reject</button>
        <button className="btn" type="button" onClick={() => choose("granted")}>Accept all</button>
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
