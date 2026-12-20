import "server-only";
import type { BasketLine } from "./types";
import { api } from "./api";
import { validRef } from "./session";

export { BASKET_COOKIE, validRef } from "./session";
export const MAX_LINE_QTY = 20; // basket_line CHECK (quantity BETWEEN 1 AND 20)

export async function readBasket(ref: string | undefined): Promise<BasketLine[]> {
  if (!validRef(ref)) return [];
  return (await api<{ lines: BasketLine[] }>("/basket", { headers: { "x-basket-ref": ref } })).lines;
}
