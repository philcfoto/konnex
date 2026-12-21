import type { Metadata } from "next";
import Link from "next/link";
import { ArchInfo } from "@/components/ArchInfo";
import { getNav } from "@/lib/catalogue";

export const metadata: Metadata = { title: "Brands" };

export default async function Brands() {
  const { brands } = await getNav();
  return (
    <>
      <ArchInfo route="/brands" mode="static" data="GET /catalogue/nav (cached)" cache="Prerendered at build; refreshed with the catalogue tag" why="The brand list changes rarely and is the same for everyone." />
      <div className="list-head"><h1>Brands</h1><span className="meta">{brands.length} brands</span></div>
      <nav className="subcats wide" aria-label="Brands">
        {brands.map((b) => <Link key={b.slug} href={`/b/${b.slug}`} prefetch={false}>{b.name} <span>{b.products.toLocaleString("en-GB")}</span></Link>)}
      </nav>
    </>
  );
}
