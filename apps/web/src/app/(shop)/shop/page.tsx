import type { Metadata } from "next";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { activityName, readFilters } from "@/lib/filters";

export const metadata: Metadata = { title: "Shop" };

async function Results({ searchParams }: PageProps<"/shop">) {
  const sp = await searchParams;
  // The menu links here with one filter set; name the page after it.
  const { gender, activity, sale } = readFilters(sp);
  const title = gender.length === 1 && !activity.length ? gender[0] : activity.length === 1 && !gender.length ? activityName(activity[0]) : sale ? "Sale" : "All products";
  return <Listing title={title} sp={sp} basePath="/shop" listId="shop_all" listName="All products" />;
}

export default function Shop(props: PageProps<"/shop">) {
  return (
    <>
      <ArchInfo
        route="/shop"
        mode="dynamic"
        data="GET /products: one page of 48 with filter counts, from PostgreSQL"
        cache="Shell prerendered; each filtered view is cached under the catalogue tag after its first visit"
        why="Filters live in the URL so every filtered view can be shared, bookmarked and crawled. The database filters and counts, so the page stays the same size however large the range grows."
      />
      <Suspense fallback={<div className="list-head"><h1>All products</h1></div>}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
