import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { BuyBox } from "@/components/BuyBox";
import { ListTracker } from "@/components/ListTracker";
import { ProductCard } from "@/components/ProductCard";
import { itemFromSummary } from "@/lib/analytics";
import { getPopularSlugs, getProductView } from "@/lib/catalogue";

export async function generateStaticParams() {
  return (await getPopularSlugs()).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const p = (await getProductView((await params).slug))?.product;
  return p ? { title: p.name, description: p.tagline } : { title: "Product not found" };
}

async function ProductBody({ params }: { params: PageProps<"/p/[slug]">["params"] }) {
  const { slug } = await params;
  const view = await getProductView(slug);
  if (!view) notFound();
  const { product: p, path, related, brandSlug } = view;
  const items = related.map((x, i) => itemFromSummary(x, { index: i, item_list_id: "related", item_list_name: "You might also like" }));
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
        <Link href="/">Home</Link> / {path.map((c) => <span key={c.slug}><Link href={`/c/${c.slug}`}>{c.name}</Link> / </span>)}{p.name}
      </nav>
      <BuyBox p={p} />
      <p className="more-brand"><Link href={`/b/${brandSlug}`}>See everything from {p.brand}</Link></p>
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
        data="GET /products/[slug] (cached); live stock from GET /api/stock/[slug]"
        cache="The 100 most popular products are prerendered at build (generateStaticParams); the rest are rendered on their first visit, then cached"
        why="Product pages carry most of the traffic, so they are static HTML from the CDN. Only stock is live, fetched by a small client island, so a sale never forces a rebuild."
      />
      <Suspense fallback={<div className="pdp" aria-busy="true" />}>
        <ProductBody params={params} />
      </Suspense>
    </>
  );
}
