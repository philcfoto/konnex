import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { BuyBox } from "@/components/BuyBox";
import { ListTracker } from "@/components/ListTracker";
import { ProductCard } from "@/components/ProductCard";
import { itemFromProduct } from "@/lib/analytics";
import { getCatalogue, getProduct } from "@/lib/catalogue";

export async function generateStaticParams() {
  const { products } = await getCatalogue();
  return products.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const p = await getProduct((await params).slug);
  return p ? { title: p.name, description: p.tagline } : { title: "Product not found" };
}

async function ProductBody({ params }: { params: PageProps<"/p/[slug]">["params"] }) {
  const { slug } = await params;
  const p = await getProduct(slug);
  if (!p) notFound();
  const { products } = await getCatalogue();
  const related = products.filter((x) => x.category === p.category && x.id !== p.id).slice(0, 8);
  const items = related.map((x, i) => itemFromProduct(x, null, 1, { index: i, item_list_id: "related", item_list_name: "You might also like" }));
  // Product structured data for Google Shopping and rich results.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    name: p.name,
    description: p.tagline,
    brand: { "@type": "Brand", name: p.brand },
    productGroupID: `KX${String(p.id).padStart(4, "0")}`,
    variesBy: ["https://schema.org/color", "https://schema.org/size"],
    aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating, reviewCount: p.reviews },
    hasVariant: p.variants.map((v) => ({
      "@type": "Product", sku: v.sku, color: v.colour, size: v.size,
      offers: { "@type": "Offer", price: (p.price / 100).toFixed(2), priceCurrency: "GBP", availability: v.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock" },
    })),
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/">Home</Link> / <Link href={`/c/${p.category}`}>{p.categoryName}</Link> / {p.name}
      </nav>
      <BuyBox p={p} />
      {related.length > 0 && (
        <>
          <h2 className="section">You might also like</h2>
          <ListTracker listId="related" listName="You might also like" items={items}>
            <div className="rail">{related.map((x, i) => <ProductCard key={x.id} p={x} index={i} />)}</div>
          </ListTracker>
        </>
      )}
    </>
  );
}

export default function ProductPage({ params }: PageProps<"/p/[slug]">) {
  return (
    <>
      <ArchInfo
        route="/p/[slug]"
        mode="isr"
        data="Product from the cached catalogue; live stock from GET /api/stock/[slug]"
        cache="Every product prerendered at build (generateStaticParams); new products get an app shell, then a cached page"
        why="Product pages carry most of the traffic, so they are static HTML from the CDN. Only stock is live, fetched by a small client island, so a sale never forces a rebuild."
      />
      <Suspense fallback={<div className="pdp" aria-busy="true" />}>
        <ProductBody params={params} />
      </Suspense>
    </>
  );
}
