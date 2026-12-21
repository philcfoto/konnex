"use client";
import { useEffect, useState } from "react";
import { archHistory, type ArchEvent } from "@/lib/analytics";
import type { PageArch } from "./ArchInfo";

const MODE_LABEL: Record<PageArch["mode"], string> = {
  static: "Prerendered (static shell, cached data)",
  isr: "Prerendered per URL, revalidated in the background",
  dynamic: "Rendered per request (streamed)",
  client: "Client-rendered, talks to the API",
};

type Health = { tags?: Record<string, string>; integrations: Record<string, string>; db: { products: number; migration: string }; api?: { runtime: string }; auth?: string };

/** Side panel that explains what the production build does on each page. */
export function ArchitectPanel() {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<PageArch | null>(null);
  const [log, setLog] = useState<ArchEvent[]>([]);
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    // Read state set before this component mounted.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLog(archHistory());
    setPage((window as unknown as { __kxPage?: PageArch }).__kxPage ?? null);
    const onLog = (e: Event) => setLog((l) => [(e as CustomEvent<ArchEvent>).detail, ...l].slice(0, 60));
    const onPage = (e: Event) => setPage((e as CustomEvent<PageArch>).detail);
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest?.("[data-arch-toggle]")) setOpen((o) => !o);
    };
    window.addEventListener("kx:log", onLog);
    window.addEventListener("kx:page", onPage);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("kx:log", onLog);
      window.removeEventListener("kx:page", onPage);
      document.removeEventListener("click", onClick);
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle("arch-open", open);
    document.querySelectorAll("[data-arch-toggle]").forEach((b) => b.setAttribute("aria-expanded", String(open)));
    if (open && !health) {
      fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => {});
    }
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, health]);

  return (
    <aside className="arch" id="arch" aria-label="Architect view" hidden={!open}>
      <div className="arch-head">
        <div>
          <strong>Architect view</strong>
          <span>How this page is built, and what each action does</span>
        </div>
        <button className="icon" type="button" onClick={() => setOpen(false)} aria-label="Close architect view">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div className="arch-body">
        {page && (
          <section className="arch-page">
            <h3>This page</h3>
            <dl>
              <dt>Route</dt><dd><code>{page.route}</code></dd>
              <dt>Rendering</dt><dd>{MODE_LABEL[page.mode]}</dd>
              <dt>Data</dt><dd>{page.data}</dd>
              <dt>Cache</dt><dd>{page.cache}</dd>
            </dl>
            <p className="arch-why">{page.why}</p>
          </section>
        )}
        {health && (
          <section>
            <h3>Integrations</h3>
            <dl>
              <dt>Payments</dt><dd>{health.integrations.payments === "stripe" ? "Stripe test mode" : "Simulated Stripe test cards"}</dd>
              <dt>API</dt><dd>{health.api?.runtime === "aws" ? "API Gateway + Lambda (data functions in the VPC, edge outside)" : "Local API server (same routes as the Lambdas)"}</dd>
              <dt>Events</dt><dd>{health.integrations.events === "dynamodb" ? "DynamoDB event table + streams" : "In-process event bus (stands in for DynamoDB)"}</dd>
              <dt>Sign-in</dt><dd>{health.auth === "cognito" ? "Cognito hosted sign-in" : "Local demo sign-in"}</dd>
              <dt>Order email</dt><dd>SES ({health.integrations.email})</dd>
              <dt>Marketing email</dt><dd>Klaviyo ({health.integrations.klaviyo})</dd>
              <dt>SMS</dt><dd>Twilio ({health.integrations.twilio})</dd>
              <dt>Tags</dt>
              <dd>
                GTM: {health.integrations.gtm}
                {health.tags && health.integrations.gtm !== "dataLayer only" && (
                  <> · {Object.entries(health.tags).filter(([k]) => k !== "GTM").map(([k, v]) => `${k} ${v}`).join(", ")}</>
                )}
              </dd>
              <dt>Database</dt><dd>PostgreSQL, {health.db.products} live products, migration {health.db.migration}</dd>
            </dl>
          </section>
        )}
        <section>
          <div className="arch-log-head">
            <h3>Live event log</h3>
            <button className="link" type="button" onClick={() => setLog([])}>Clear</button>
          </div>
          <ol className="arch-log" aria-live="polite">
            {log.map((e, i) => (
              <li key={log.length - i}>
                <div className="ev"><b>{e.name}</b><time>{e.at}</time></div>
                {e.detail && <div className="route">{e.detail}</div>}
                {e.data !== undefined && (
                  <details className="dl">
                    <summary>dataLayer payload</summary>
                    <pre>{JSON.stringify(e.data, null, 2)}</pre>
                  </details>
                )}
                {e.dests && e.dests.length > 0 && (
                  <div className="dest">
                    {e.dests.map((d) => (
                      <span key={d.name} className={d.blocked ? "blocked" : d.server ? "server" : undefined}>{d.name}</span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </aside>
  );
}
