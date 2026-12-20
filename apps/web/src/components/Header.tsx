"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { BasketCount } from "./Providers";

function SearchBox() {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) router.push(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <label className="sr-only" htmlFor="q">Search products</label>
      <input id="q" name="q" type="search" placeholder="Search jackets, boots, tents…" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
      <button type="submit" aria-label="Search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
      </button>
    </form>
  );
}

export function HeaderBar({ children }: { children: React.ReactNode }) {
  return (
    <header className="top">
      <div className="top-inner">
        <Link className="logo" href="/" aria-label="Konnex home">
          <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#1f4d3a" /><path d="M6 24 L13 11 L17 18 L20 13 L26 24 Z" fill="#d9692b" /></svg>
          <span>KONNEX</span>
        </Link>
        <Suspense fallback={<div className="search" />}>
          <SearchBox />
        </Suspense>
        <div className="top-actions">
          <button className="arch-toggle" type="button" data-arch-toggle aria-controls="arch">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="8.5" y="14" width="7" height="7" rx="1.5" /><path d="M6.5 10v2h11v-2M12 12v2" /></svg>
            <span>Architect view</span>
          </button>
          <Link className="basket-link" href="/account" aria-label="Your account" prefetch={false}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
          </Link>
          <Link className="basket-link" href="/basket" aria-label="Basket">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>
            <BasketCount />
          </Link>
        </div>
      </div>
      {children}
    </header>
  );
}

type Cat = { slug: string; name: string };

/** Without the current path (static shell); CategoryNav adds the active state. */
export function CategoryNavView({ categories, path = "" }: { categories: Cat[]; path?: string }) {
  return (
    <nav className="cats" aria-label="Categories">
      <Link href="/shop" className={path === "/shop" ? "on" : undefined} aria-current={path === "/shop" ? "page" : undefined}>All</Link>
      {categories.map((c) => {
        const on = path === `/c/${c.slug}`;
        return (
          <Link key={c.slug} href={`/c/${c.slug}`} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
            {c.name}
          </Link>
        );
      })}
    </nav>
  );
}

export function CategoryNav({ categories }: { categories: Cat[] }) {
  return <CategoryNavView categories={categories} path={usePathname()} />;
}

export function TabBar() {
  return <TabBarView path={usePathname()} />;
}

export function TabBarView({ path = "" }: { path?: string }) {
  const tab = !path ? "" : path === "/" ? "home" : path.startsWith("/search") ? "search" : path.startsWith("/basket") || path.startsWith("/checkout") ? "basket" : "shop";
  const cls = (t: string) => (tab === t ? "on" : undefined);
  return (
    <nav className="tabbar" aria-label="Main">
      <Link href="/" className={cls("home")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>Home</Link>
      <Link href="/shop" className={cls("shop")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>Shop</Link>
      <Link href="/search" className={cls("search")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>Search</Link>
      <Link href="/basket" className={cls("basket")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>Basket<BasketCount /></Link>
      <button type="button" data-arch-toggle><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="8.5" y="14" width="7" height="7" rx="1.5" /></svg>Architect</button>
    </nav>
  );
}
