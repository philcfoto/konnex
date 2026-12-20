// The shopper's welcome-offer state, kept in the browser between visits.
export type WelcomeState = {
  code?: string | null;
  email?: string;
  phone?: string;
  pendingRef?: string;
  pendingChannel?: "email" | "sms";
  demoOtp?: string;
  dismissedAt?: number;
  applied?: string | null;
};
const KEY = "kx-welcome";

export function loadWelcome(): WelcomeState {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as WelcomeState;
  } catch {
    return {};
  }
}

export function saveWelcome(patch: Partial<WelcomeState>): WelcomeState {
  const next = { ...loadWelcome(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  window.dispatchEvent(new CustomEvent("kx:welcome", { detail: next }));
  return next;
}
