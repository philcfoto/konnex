import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: { default: "Admin", template: "%s | Konnex admin" }, robots: { index: false, follow: false } };

// The back office's own chrome: no storefront header, tag manager, consent
// banner or sign-up pop-up. Each page checks the admin group itself, and the
// admin API checks it again on every call (ADR 0011).
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="admin">
      <header className="admin-bar">
        <Link href="/admin" className="admin-brand">Konnex <span>admin</span></Link>
        <nav aria-label="Admin">
          <Link href="/admin">Dashboard</Link>
          <Link href="/admin/orders">Orders</Link>
          <Link href="/admin/products">Products</Link>
          <Link href="/admin/customers">Customers</Link>
          <Link href="/admin/marketing">Marketing</Link>
          <Link href="/admin/integrations">Integrations</Link>
          <Link href="/admin/audit">Audit log</Link>
        </nav>
        <div className="admin-bar-end">
          <Link href="/" prefetch={false}>View shop</Link>
          <Link href="/auth/logout" prefetch={false}>Sign out</Link>
        </div>
      </header>
      <main id="main" className="admin-main">{children}</main>
    </div>
  );
}
