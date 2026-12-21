"use client";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { archLog, consent, identify, trackSignUp } from "@/lib/analytics";
import { loadWelcome, saveWelcome, type WelcomeState } from "@/lib/welcome";
import { useBasket } from "./Providers";

type Step = "start" | "email-sent" | "sms-sent" | "done";
type ApiResult = {
  status: "pending_email" | "pending_sms" | "active" | "error";
  ref?: string; provider?: string; demoOtp?: string; code?: string | null; note?: string; message?: string; error?: string;
};

export async function signupApi(path: string, payload: unknown): Promise<ApiResult> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => ({}))) as ApiResult;
  if (!res.ok && data.status !== "error") return { status: "error", message: data.error ?? "Something went wrong." };
  return data;
}

/** Records the result of a sign-up call in browser state and the architect log. */
export function handleSignupResult(r: ApiResult, channel: "email" | "sms", contact: string, source: string): WelcomeState {
  if (channel === "email" && r.status !== "error") identify(contact, source);
  if (r.status === "active") trackSignUp(channel, source);
  if (r.status === "pending_email") {
    archLog({
      name: r.provider === "klaviyo" ? "POST a.klaviyo.com/client/subscriptions" : "klaviyo.subscribe (stub)",
      detail: `${contact} subscribed via /api/signup · source: ${source} · double opt-in email ${r.provider === "klaviyo" ? "sent by Klaviyo" : "shown in the demo inbox"}`,
      dests: [{ name: "PostgreSQL (signup)", server: true }, { name: "Klaviyo", server: true, blocked: r.provider !== "klaviyo" }],
    });
    return saveWelcome({ email: contact, pendingRef: r.ref, pendingChannel: "email" });
  }
  if (r.status === "pending_sms") {
    archLog({
      name: r.provider === "twilio" ? "POST verify.twilio.com/v2/.../Verifications" : "twilio.verify (stub)",
      detail: `One-time code sent to ${contact} to prove the number`,
      dests: [{ name: "PostgreSQL (signup)", server: true }, { name: "Twilio Verify", server: true, blocked: r.provider !== "twilio" }],
    });
    return saveWelcome({ phone: contact, pendingRef: r.ref, pendingChannel: "sms", demoOtp: r.demoOtp });
  }
  if (r.status === "active") {
    if (r.code) {
      archLog({
        name: "discount.issued",
        detail: `${r.code}: 10% off, single use, first order only, 30 days (discount_code)`,
        dests: [{ name: "PostgreSQL", server: true }, { name: channel === "email" ? "Klaviyo welcome flow" : "Twilio Messaging", server: true }],
      });
    }
    return saveWelcome({ code: r.code ?? null, pendingRef: undefined, demoOtp: undefined });
  }
  return loadWelcome();
}

/**
 * 10% welcome offer. Opens after 6 seconds or on exit intent, never on
 * checkout, once the cookie choice is made; suppressed for 7 days after a
 * dismissal and for anyone who already has a code.
 */
export function WelcomePopup() {
  const path = usePathname();
  const router = useRouter();
  const { lines } = useBasket();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("start");
  const [tab, setTab] = useState<"email" | "sms">("email");
  const [w, setW] = useState<WelcomeState>({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<Element | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setW(loadWelcome());
    const onW = (e: Event) => setW((e as CustomEvent<WelcomeState>).detail);
    window.addEventListener("kx:welcome", onW);
    return () => window.removeEventListener("kx:welcome", onW);
  }, []);

  const show = useCallback((s?: Step, trigger?: string) => {
    const cur = loadWelcome();
    lastFocus.current = document.activeElement;
    setStep(s ?? (cur.code ? "done" : cur.pendingRef ? (cur.pendingChannel === "sms" ? "sms-sent" : "email-sent") : "start"));
    setErr("");
    setOpen(true);
    if (trigger) archLog({ name: "popup.shown", detail: `Trigger: ${trigger}. Suppressed for subscribers and on checkout` });
  }, []);

  const allowed = useCallback(() => {
    const cur = loadWelcome();
    if (path.startsWith("/checkout") || path.startsWith("/order")) return false;
    if (cur.code !== undefined) return false;
    if (cur.dismissedAt && Date.now() - cur.dismissedAt < 7 * 864e5) return false;
    return consent() !== null; // wait until the cookie banner is answered
  }, [path]);

  useEffect(() => {
    const t = setTimeout(() => allowed() && show(undefined, "6 seconds on site"), 6000);
    const onOut = (e: MouseEvent) => {
      if (!e.relatedTarget && e.clientY <= 0 && allowed()) show(undefined, "exit intent");
    };
    const onOpen = (e: Event) => show((e as CustomEvent<Step | undefined>).detail);
    document.addEventListener("mouseout", onOut);
    window.addEventListener("kx:promo-open", onOpen);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mouseout", onOut);
      window.removeEventListener("kx:promo-open", onOpen);
    };
  }, [allowed, show]);

  const close = useCallback(() => {
    setOpen(false);
    if (!loadWelcome().code) saveWelcome({ dismissedAt: Date.now() });
    (lastFocus.current as HTMLElement | null)?.focus?.();
  }, []);

  // Focus trap and Escape, as a modal dialog should.
  useEffect(() => {
    if (!open) return;
    const box = boxRef.current;
    box?.querySelector<HTMLElement>("input, [data-first]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key !== "Tab" || !box) return;
      const f = [...box.querySelectorAll<HTMLElement>("button, input, a[href]")].filter((x) => !x.hasAttribute("disabled"));
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, step, tab, close]);

  async function submitEmail(form: FormData) {
    const email = String(form.get("email") ?? "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setErr("Enter a valid email address");
    setBusy(true);
    const r = await signupApi("/api/signup", { channel: "email", email, source: "welcome_popup" });
    setBusy(false);
    if (r.status === "error") return setErr(r.message ?? "Something went wrong");
    handleSignupResult(r, "email", email, "welcome_popup");
    setNote(r.note ?? "");
    setStep(r.status === "active" ? "done" : "email-sent");
  }

  async function submitSms(form: FormData) {
    const phone = String(form.get("phone") ?? "").trim();
    if (!/^(\+447|07)\d{9}$/.test(phone.replace(/[\s()-]/g, ""))) return setErr("Enter a UK mobile number, like 07700 900123");
    if (!form.get("smsOk")) return setErr("Tick the box to agree to texts");
    setBusy(true);
    const r = await signupApi("/api/signup", { channel: "sms", phone, source: "welcome_popup", smsConsent: true });
    setBusy(false);
    if (r.status === "error") return setErr(r.message ?? "Something went wrong");
    handleSignupResult(r, "sms", phone, "welcome_popup");
    setNote(r.note ?? "");
    setStep(r.status === "active" ? "done" : "sms-sent");
  }

  async function confirm() {
    if (!w.pendingRef) return;
    setBusy(true);
    const r = await signupApi("/api/signup/confirm", { ref: w.pendingRef });
    setBusy(false);
    if (r.status === "error") return setErr(r.message ?? "Couldn't confirm");
    archLog({ name: "profile.subscribed (email)", detail: "Double opt-in confirmed: consent recorded with timestamp and source", dests: [{ name: "PostgreSQL", server: true }] });
    handleSignupResult(r, "email", w.email ?? "", "welcome_popup");
    setNote(r.note ?? "");
    setStep("done");
  }

  async function verify(form: FormData) {
    const otp = String(form.get("otp") ?? "").trim();
    if (!/^\d{6}$/.test(otp)) return setErr("Enter the 6-digit code");
    setBusy(true);
    const r = await signupApi("/api/signup/verify", { ref: w.pendingRef, otp });
    setBusy(false);
    if (r.status === "error") return setErr(r.message ?? r.error ?? "That code doesn't match");
    archLog({ name: "twilio.verify approved", detail: "Number proved; SMS consent recorded", dests: [{ name: "Twilio Verify", server: true }, { name: "PostgreSQL", server: true }] });
    handleSignupResult(r, "sms", w.phone ?? "", "welcome_popup");
    setNote(r.note ?? "");
    setStep("done");
  }

  const restart = () => {
    saveWelcome({ pendingRef: undefined, demoOtp: undefined });
    setErr("");
    setStep("start");
  };

  const onSubmit = (fn: (f: FormData) => Promise<void> | void) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErr("");
    void fn(new FormData(e.currentTarget));
  };

  const tabVisible = !open && w.code === undefined && !path.startsWith("/checkout") && !path.startsWith("/order");

  return (
    <>
      <button className="promo-tab" type="button" hidden={!tabVisible} onClick={() => show()}>Get 10% off</button>
      {open && (
        <div className="modal-backdrop promo-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
          <div className="modal promo" role="dialog" aria-modal="true" aria-labelledby="promoTitle" ref={boxRef}>
            <button className="icon promo-close" type="button" onClick={close} aria-label="Close">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
            {step === "start" && (
              <>
                <div className="promo-art" aria-hidden="true"><span>10%</span><small>off your first order</small></div>
                <h3 id="promoTitle">Join Konnex and save 10%</h3>
                <p>Get your code by email or text, plus first access to offers and new kit.</p>
                <div className="promo-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={tab === "email"} onClick={() => { setTab("email"); setErr(""); }}>Email me</button>
                  <button type="button" role="tab" aria-selected={tab === "sms"} onClick={() => { setTab("sms"); setErr(""); }}>Text me</button>
                </div>
                {tab === "email" ? (
                  <form className="form promo-form" noValidate onSubmit={onSubmit(submitEmail)}>
                    <div className="field">
                      <label htmlFor="pEmail">Email address</label>
                      <input id="pEmail" name="email" type="email" autoComplete="email" placeholder="you@example.com" defaultValue={w.email ?? ""} aria-describedby="pEmailMsg" />
                      <span className="msg" id="pEmailMsg">{err}</span>
                    </div>
                    <button className="btn block accent" type="submit" disabled={busy}>{busy ? "Sending…" : "Get my 10% code"}</button>
                    <p className="promo-legal">By signing up you agree to receive Konnex marketing emails. Unsubscribe any time. One code per customer.</p>
                  </form>
                ) : (
                  <form className="form promo-form" noValidate onSubmit={onSubmit(submitSms)}>
                    <div className="field">
                      <label htmlFor="pPhone">UK mobile number</label>
                      <input id="pPhone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07700 900123" aria-describedby="pPhoneHint pPhoneMsg" />
                      <span className="hint" id="pPhoneHint">Demo: use an Ofcom drama number such as 07700 900123.</span>
                      <span className="msg" id="pPhoneMsg">{err}</span>
                    </div>
                    <label className="toggle"><input type="checkbox" name="smsOk" /> Yes, text me offers. Reply STOP to opt out.</label>
                    <button className="btn block accent" type="submit" disabled={busy}>{busy ? "Sending…" : "Text me a code"}</button>
                    <p className="promo-legal">We&apos;ll send a 6-digit code to confirm your number. Up to 4 texts a month. One code per customer.</p>
                  </form>
                )}
              </>
            )}
            {step === "email-sent" && (
              <>
                <h3 id="promoTitle">Check your inbox</h3>
                <p>We&apos;ve sent a confirmation email to <strong>{w.email}</strong>. Confirm it to activate your 10% code.</p>
                <div className="demo-device">
                  <div className="demo-label">Demo inbox</div>
                  <div className="mail">
                    <div className="mail-from"><strong>Konnex</strong><span>now</span></div>
                    <div className="mail-subj">Please confirm your subscription</div>
                    <div className="mail-body">Tap below to confirm and unlock 10% off your first order.</div>
                    <button className="btn block" type="button" data-first onClick={confirm} disabled={busy}>Confirm my email</button>
                  </div>
                </div>
                {err && <p className="msg" role="alert">{err}</p>}
                <button className="link" type="button" onClick={restart}>Use a different email</button>
              </>
            )}
            {step === "sms-sent" && (
              <>
                <h3 id="promoTitle">Enter your code</h3>
                <p>We&apos;ve texted a 6-digit code to <strong>{w.phone}</strong>.</p>
                {w.demoOtp && (
                  <div className="demo-device">
                    <div className="demo-label">Demo phone</div>
                    <div className="sms-bubble"><small>Konnex · now</small>Your Konnex verification code is <strong>{w.demoOtp}</strong>. It expires in 10 minutes.</div>
                  </div>
                )}
                <form className="form promo-form" noValidate onSubmit={onSubmit(verify)}>
                  <div className="field">
                    <label htmlFor="pOtp">Verification code</label>
                    <input id="pOtp" name="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" aria-describedby="pOtpMsg" />
                    <span className="msg" id="pOtpMsg">{err}</span>
                  </div>
                  <button className="btn block accent" type="submit" disabled={busy}>Verify and get my code</button>
                </form>
                <button className="link" type="button" onClick={restart}>Change number</button>
              </>
            )}
            {step === "done" && (
              <>
                <div className="tick" style={{ margin: "0 auto 10px" }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
                </div>
                {w.code ? (
                  <>
                    <h3 id="promoTitle">Your 10% code is active</h3>
                    <p>{note || "It works once, on your first order, for 30 days."}</p>
                    <div className="code-box">
                      <code>{w.code}</code>
                      <button className="btn ghost" type="button" data-first onClick={() => void navigator.clipboard?.writeText(w.code!)}>Copy</button>
                    </div>
                    <button
                      className="btn block accent"
                      type="button"
                      onClick={() => {
                        saveWelcome({ applied: w.code });
                        setOpen(false);
                        router.push(lines.length ? "/basket" : "/shop");
                      }}
                    >
                      {lines.length ? "Apply to my basket" : "Start shopping"}
                    </button>
                  </>
                ) : (
                  <>
                    <h3 id="promoTitle">You&apos;re subscribed</h3>
                    <p>{note || "Thanks for signing up."}</p>
                    <button className="btn block" type="button" data-first onClick={() => setOpen(false)}>Carry on shopping</button>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
