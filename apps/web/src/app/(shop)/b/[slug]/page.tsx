import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { getNav } from "@/lib/catalogue";

const getBrand = async (slug: string) => (await getNav()).brands.find((b) => b.slug === slug) ?? null;

export async function generateStaticParams() {
  return (await getNav()).brands.map((b) => ({ slug: b.slug }));
}

export async function generateMetadata({ params }: PageProps<"/b/[slug]">): Promise<Metadata> {
  return { title: (await getBrand((await params).slug))?.name ?? "Brand" };
}

async function Results({ params, searchParams }: PageProps<"/b/[slug]">) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  if (!brand) notFound();
  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb"><Link href="/">Home</Link> / <Link href="/brands">Brands</Link> / {brand.name}</nav>
      <Listing title={brand.name} scope={{ brandSlug: slug }} sp={await searchParams} basePath={`/b/${slug}`} listId={`brand_${slug}`} listName={`Brand: ${brand.name}`} />
    </>
  );
}

export default function BrandPage(props: PageProps<"/b/[slug]">) {
  return (
    <>
      <ArchInfo
        route="/b/[slug]"
        mode="isr"
        data="GET /products?brandSlug=…: one page of the brand's range with filter counts"
        cache="One prerendered shell per brand; filters stream from the URL"
        why="Shoppers search for brands by name, so each has a page of its own to land on."
      />
      <Suspense fallback={<div className="list-head"><h1>Loading…</h1></div>}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
