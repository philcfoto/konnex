import Link from "next/link";
import type { AdminGate } from "@/lib/admin";

/** What a signed-out or non-admin visitor sees instead of a console page. */
export function AdminGateView({ gate, next }: { gate: Exclude<AdminGate, { state: "ok" }>; next: string }) {
  if (gate.state === "signed-out") {
    return (
      <div className="admin-gate">
        <h1>Konnex admin</h1>
        <p>Sign in with an account in the Cognito admin group to use the back office.</p>
        <Link className="btn" href={`/auth/login?next=${encodeURIComponent(next)}`} prefetch={false}>Sign in</Link>
      </div>
    );
  }
  return (
    <div className="admin-gate">
      <h1>No admin access</h1>
      <p>
        {gate.email ? <>You&apos;re signed in as <strong>{gate.email}</strong>, which isn&apos;t</> : "This account isn't"} in the admin group.
        Ask an administrator to add you to the Cognito <code>admin</code> group, then sign in again.
      </p>
      <Link className="btn ghost" href="/auth/logout" prefetch={false}>Sign out</Link>
    </div>
  );
}
