import type { Metadata } from "next";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { getCatalogue } from "@/lib/catalogue";
import { readFilters, readPage } from "@/lib/filters";

export const metadata: Metadata = { title: "All products" };

async function Results({ searchParams }: PageProps<"/shop">) {
  const sp = await searchParams;
  const f = readFilters(sp);
  const { products } = await getCatalogue();
  return <Listing title="All products" base={products} f={f} page={readPage(sp)} basePath="/shop" listId="shop_all" listName="All products" />;
}

export default function Shop(props: PageProps<"/shop">) {
  return (
    <>
      <ArchInfo
        route="/shop"
        mode="dynamic"
        data="Cached catalogue, filtered and sorted on the server from the URL"
        cache="Shell prerendered; results stream per request from the cached catalogue (no database hit)"
        why="Filters live in the URL so every filtered view can be shared, bookmarked and crawled. Filtering the cached catalogue in memory is cheaper than a query per click."
      />
      <Suspense fallback={<div className="list-head"><h1>All products</h1></div>}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
