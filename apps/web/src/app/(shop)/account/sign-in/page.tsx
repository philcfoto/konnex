import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { cognito, safeNext } from "@/lib/auth";

export const metadata: Metadata = { title: "Demo sign-in" };

async function Form({ searchParams }: PageProps<"/account/sign-in">) {
  const sp = await searchParams;
  if (cognito()) redirect("/auth/login");
  const next = safeNext(typeof sp.next === "string" ? sp.next : null);
  return (
    <form className="form" method="post" action="/auth/demo" style={{ maxWidth: 420, margin: "0 auto" }}>
      <h1 className="page-title">Demo sign-in</h1>
      <p className="note">
        Cognito isn&apos;t configured for this storefront, so this local stand-in signs you in with just an email. Use the email from an
        order you placed to see it on your account. In AWS, Cognito&apos;s hosted sign-in replaces this page.
      </p>
      {next.startsWith("/admin") && (
        <p className="note">
          For the admin console, sign in as <strong>admin@konnex.local</strong> (or an email listed in KONNEX_DEV_ADMINS), which this
          stand-in puts in the admin group.
        </p>
      )}
      <input type="hidden" name="next" value={next} />
      <div className={`field${sp.error ? " err" : ""}`}>
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        {sp.error && <div className="msg">Enter a valid email address.</div>}
      </div>
      <button className="btn block" type="submit">Sign in</button>
    </form>
  );
}

export default function DemoSignIn(props: PageProps<"/account/sign-in">) {
  return (
    <Suspense fallback={null}>
      <Form {...props} />
    </Suspense>
  );
}
