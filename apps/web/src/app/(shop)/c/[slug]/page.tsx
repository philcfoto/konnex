import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { getCategory, getNav } from "@/lib/catalogue";

export async function generateStaticParams() {
  const { categories } = await getNav();
  return categories.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: PageProps<"/c/[slug]">): Promise<Metadata> {
  const c = await getCategory((await params).slug);
  return { title: c?.name ?? "Category" };
}

async function Results({ params, searchParams }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  const cat = await getCategory(slug);
  if (!cat) notFound();
  const { categories } = await getNav();
  const path = [];
  for (let c = categories.find((x) => x.slug === cat.parent); c; c = categories.find((x) => x.slug === c!.parent)) path.unshift(c);
  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/">Home</Link> / {path.map((c) => <span key={c.slug}><Link href={`/c/${c.slug}`}>{c.name}</Link> / </span>)}{cat.name}
      </nav>
      <Listing title={cat.name} scope={{ category: slug }} sp={await searchParams} basePath={`/c/${slug}`} listId={`category_${slug}`} listName={`Category: ${cat.name}`} />
    </>
  );
}

export default function CategoryPage(props: PageProps<"/c/[slug]">) {
  return (
    <>
      <ArchInfo
        route="/c/[slug]"
        mode="isr"
        data="GET /products?category=…: the category and everything under it, one page at a time"
        cache="One prerendered shell per category from generateStaticParams; filters stream from the URL"
        why="Category pages are the main landing pages from ads and search, so they are prebuilt and served from the CDN."
      />
      <Suspense fallback={<div className="list-head"><h1>Loading…</h1></div>}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
