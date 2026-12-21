import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { api, ApiError } from "@/lib/api";
import { cognito } from "@/lib/auth";
import { money } from "@/lib/money";
import { ID_TOKEN_COOKIE } from "@/lib/session";
import type { OrderView } from "@/lib/types";

export const metadata: Metadata = { title: "Your account" };

type Account = { email: string | null; firstName: string | null; customerRef: string | null; linked: "existing" | "by_email" | "none"; orders: OrderView[] };

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function SignIn({ expired }: { expired?: boolean }) {
  return (
    <div className="empty">
      <h1 className="page-title">Your account</h1>
      <p>{expired ? "Your session has ended. Sign in again to see your orders." : "Sign in to see every order you've placed with this email, on any device."}</p>
      <Link className="btn" href="/auth/login?next=/account" prefetch={false}>Sign in or create an account</Link>
      {!cognito() && <p className="note">Cognito isn&apos;t configured here, so this uses the local demo sign-in.</p>}
    </div>
  );
}

async function AccountBody() {
  const token = (await cookies()).get(ID_TOKEN_COOKIE)?.value;
  if (!token) return <SignIn />;
  let a: Account;
  try {
    a = await api<Account>("/account", { token });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return <SignIn expired />;
    throw e;
  }
  return (
    <div>
      <h1 className="page-title">{a.firstName ? `Hello, ${a.firstName}` : "Your account"}</h1>
      <p className="note">
        Signed in as <strong>{a.email}</strong>.{" "}
        {a.linked === "by_email" && "We found your earlier orders with this email and linked them to your login. "}
        {a.linked === "none" && "There are no orders with this email yet. "}
        <Link href="/auth/logout" prefetch={false}>Sign out</Link>
      </p>
      {a.orders.length === 0 ? (
        <div className="empty">
          <p>No orders yet.</p>
          <Link className="btn" href="/shop">Start shopping</Link>
        </div>
      ) : (
        <div className="account-orders">
          {a.orders.map((o) => (
            <div className="line" key={o.orderNumber}>
              <div>
                <h3>{o.orderNumber} · {date.format(new Date(o.placedAt))}</h3>
                <div className="opts-txt">
                  {o.lines.length} item{o.lines.length === 1 ? "" : "s"}: {o.lines.slice(0, 3).map((l) => l.name).join(", ")}
                  {o.lines.length > 3 ? "…" : ""}
                </div>
                <div className="row"><span className="opts-txt">{o.status.replace(/_/g, " ")}</span><strong>{money(o.total)}</strong></div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AccountPage() {
  return (
    <>
      <ArchInfo
        route="/account"
        mode="dynamic"
        data="GET /account on the Konnex API with the Cognito ID token; the JWT authoriser checks it before the data function runs"
        cache="Never cached: personal data"
        why="Cognito proves who the shopper is; PostgreSQL holds the customer and links the login by cognito_sub. The first sign-in with a verified email links earlier guest orders."
      />
      <Suspense fallback={<h1 className="page-title">Loading your account…</h1>}>
        <AccountBody />
      </Suspense>
    </>
  );
}
