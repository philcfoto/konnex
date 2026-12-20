"use client";
import { useState } from "react";
import { handleSignupResult, signupApi } from "./WelcomePopup";

/** "Latest offers" sign-up in the hero banner. Same Klaviyo path as the pop-up, different list. */
export function HeroSignup() {
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="hero-signup"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg({ text: "Enter a valid email address.", err: true });
        setBusy(true);
        const r = await signupApi("/api/signup", { channel: "email", email, source: "hero_form" });
        setBusy(false);
        if (r.status === "error") return setMsg({ text: r.message ?? "Something went wrong.", err: true });
        handleSignupResult(r, "email", email, "hero_form");
        if (r.status === "active") {
          setMsg({ text: r.note ?? "You're subscribed." });
          window.dispatchEvent(new CustomEvent("kx:promo-open", { detail: "done" }));
        } else {
          setMsg({ text: `Check ${email} to confirm your subscription.` });
          window.dispatchEvent(new CustomEvent("kx:promo-open", { detail: "email-sent" }));
        }
      }}
    >
      <label htmlFor="heroEmail">Get the latest offers and new kit by email</label>
      <div className="hero-row">
        <input id="heroEmail" name="email" type="email" autoComplete="email" placeholder="you@example.com" aria-describedby="heroMsg" />
        <button className="btn" type="submit" disabled={busy}>Sign up</button>
      </div>
      <p className={"hero-small" + (msg?.err ? " err" : "")} id="heroMsg" aria-live="polite">
        {msg?.text ?? "New subscribers get 10% off their first order. Unsubscribe any time."}
      </p>
    </form>
  );
}
