"use client";
import { useEffect, useRef } from "react";
import { track, type GAItem } from "@/lib/analytics";

/**
 * Sends view_item_list for a product grid and select_item when a card in
 * it is clicked. Wraps the server-rendered grid without re-rendering it.
 */
export function ListTracker({ listId, listName, items, children }: { listId: string; listName: string; items: GAItem[]; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const key = listId + ":" + items.map((i) => i.item_id).join(",");
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  });
  useEffect(() => {
    const list = itemsRef.current;
    if (list.length) {
      track("view_item_list", { item_list_id: listId, item_list_name: listName, items: list.slice(0, 20) }, `${list.length} items · ${listName}`);
    }
  }, [key, listId, listName]);
  return (
    <div
      ref={ref}
      onClick={(e) => {
        const card = (e.target as Element).closest<HTMLElement>("a.card[data-slug]");
        if (!card) return;
        const i = Number(card.dataset.index);
        const item = itemsRef.current[i];
        if (item) track("select_item", { item_list_id: listId, item_list_name: listName, items: [item] }, card.dataset.slug);
      }}
    >
      {children}
    </div>
  );
}
