"use server";

import { redirect } from "next/navigation";
import { adminApi, adminGate, isGate } from "@/lib/admin";
import { ApiError } from "@/lib/api";

// Server actions for the integrations page. The admin API checks the admin
// group, audits each action and, for retries and runs, writes the outbox
// event that the sync or the Reconcile function picks up (ADR 0011).

async function run(path: string, body: unknown, done: string, back = "/admin/integrations") {
  const gate = await adminGate();
  if (gate.state !== "ok") redirect(back);
  let error: string | null = null;
  try {
    const r = await adminApi(gate, path, body);
    if (isGate(r)) error = "Your session has ended or lacks admin access.";
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    error = e.message;
  }
  const sep = back.includes("?") ? "&" : "?";
  redirect(`${back}${sep}${error ? `error=${encodeURIComponent(error)}` : `done=${encodeURIComponent(done)}`}`);
}

const idOf = (formData: FormData) => {
  const id = String(formData.get("id") ?? "");
  if (!/^\d{1,12}$/.test(id)) redirect("/admin/integrations");
  return id;
};

/** Keeps the list's filters after an action, and nothing else from the form. */
const backOf = (formData: FormData) => {
  const qs = new URLSearchParams();
  for (const k of ["system", "problem"]) {
    const v = String(formData.get(k) ?? "");
    if (/^[a-z_]{2,20}$/.test(v)) qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `/admin/integrations?${s}` : "/admin/integrations";
};

export async function retryIssue(formData: FormData) {
  const id = idOf(formData);
  await run(`/admin/integrations/issues/${id}/retry`, {}, `Issue ${id} sent to Salesforce and Klaviyo again. It closes itself when the sync works.`, backOf(formData));
}

export async function dismissIssue(formData: FormData) {
  const id = idOf(formData);
  const note = String(formData.get("note") ?? "").trim();
  await run(`/admin/integrations/issues/${id}/dismiss`, { note }, `Issue ${id} dismissed.`, backOf(formData));
}

export async function requestRun(formData: FormData) {
  const what = String(formData.get("what") ?? "");
  if (what === "reconcile") await run("/admin/integrations/runs", { kind: "reconcile" }, "Reconcile requested. It takes a minute or two; refresh to see the result.");
  const system = what === "backfill-salesforce" ? "salesforce" : what === "backfill-klaviyo" ? "klaviyo" : null;
  if (!system) redirect("/admin/integrations");
  const limit = Number(formData.get("limit"));
  await run("/admin/integrations/runs", { kind: "backfill", system, limit }, `Backfill to ${system === "salesforce" ? "Salesforce" : "Klaviyo"} requested. Refresh in a minute to see the result.`);
}

export async function relayOutbox() {
  const gate = await adminGate();
  if (gate.state !== "ok") redirect("/admin/integrations");
  let msg: string;
  let ok = false;
  try {
    const r = await adminApi<{ relayed: number }>(gate, "/admin/integrations/outbox/relay", {});
    if (isGate(r)) msg = "Your session has ended or lacks admin access.";
    else {
      ok = true;
      msg = r.relayed === 0 ? "Nothing was waiting." : `${r.relayed} event${r.relayed === 1 ? "" : "s"} relayed.`;
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    msg = e.message;
  }
  redirect(`/admin/integrations?${ok ? "done" : "error"}=${encodeURIComponent(msg)}#outbox`);
}
