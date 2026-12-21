import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { getCatalogue, getCategory } from "@/lib/catalogue";
import { readFilters, readPage } from "@/lib/filters";

export async function generateStaticParams() {
  const { categories } = await getCatalogue();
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
  const sp = await searchParams;
  const f = readFilters(sp);
  const { products } = await getCatalogue();
  const base = products.filter((p) => p.category === slug);
  return <Listing title={cat.name} base={base} f={f} page={readPage(sp)} basePath={`/c/${slug}`} listId={`category_${slug}`} listName={`Category: ${cat.name}`} />;
}

export default function CategoryPage(props: PageProps<"/c/[slug]">) {
  return (
    <>
      <ArchInfo
        route="/c/[slug]"
        mode="isr"
        data="Cached catalogue (one query for every page), filtered by category"
        cache="One prerendered shell per category from generateStaticParams; filters stream from the URL"
        why="Category pages are the main landing pages from ads and search, so they are prebuilt and served from the CDN."
      />
      <Suspense fallback={<div className="list-head"><h1>Loading…</h1></div>}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
