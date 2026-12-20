"use client";
import { useEffect } from "react";
import { track, type GAItem } from "@/lib/analytics";

/** GA4 purchase, once per order (transaction_id lets GA4 drop duplicates too). */
export function PurchaseTracker({ payload }: { payload: { transaction_id: string; value: number; tax: number; shipping: number; coupon?: string; items: GAItem[] } }) {
  useEffect(() => {
    const key = `kx-purchase-${payload.transaction_id}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    track("purchase", { currency: "GBP", ...payload }, payload.transaction_id);
  }, [payload]);
  return null;
}
