import { itemFromProduct } from "@/lib/analytics";
import { applyFilters, facets, sortProducts, type Filters } from "@/lib/filters";
import type { Product } from "@/lib/types";
import { FilterBar } from "./Filters";
import { ListTracker } from "./ListTracker";
import { ProductCard } from "./ProductCard";

export function Listing({
  title, base, f, basePath, q, listId, listName, corrected, emptyText,
}: {
  title: string; base: Product[]; f: Filters; basePath: string; q?: string; listId: string; listName: string;
  corrected?: string | null; emptyText?: string;
}) {
  const list = sortProducts(applyFilters(base, f), f.sort);
  const items = list.slice(0, 20).map((p, i) => itemFromProduct(p, null, 1, { index: i, item_list_id: listId, item_list_name: listName }));
  return (
    <>
      <div className="list-head">
        <h1>{title}</h1>
        <span className="meta">{list.length} products</span>
      </div>
      {corrected && (
        <div className="didyoumean">No exact matches. Showing results for <strong>{corrected}</strong>.</div>
      )}
      <FilterBar f={f} facets={facets(base)} basePath={basePath} q={q}>
        {list.length ? (
          <ListTracker listId={listId} listName={listName} items={items}>
            <div className="grid">
              {list.map((p, i) => <ProductCard key={p.id} p={p} colour={f.colour[0]} index={i} />)}
            </div>
          </ListTracker>
        ) : (
          <div className="empty">{emptyText ?? "No products match. Try removing a filter."}</div>
        )}
      </FilterBar>
    </>
  );
}
