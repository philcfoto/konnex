import { sizeRank } from "./sizes";
import type { Product } from "./types";

export type Sort = "featured" | "new" | "price-asc" | "price-desc" | "rating";
export const SORTS: [Sort, string][] = [
  ["featured", "Featured"],
  ["new", "New in"],
  ["price-asc", "Price: low to high"],
  ["price-desc", "Price: high to low"],
  ["rating", "Top rated"],
];

export type Filters = {
  brand: string[];
  gender: string[];
  size: string[];
  colour: string[];
  max: number | null; // pounds
  stock: boolean;
  sale: boolean;
  sort: Sort;
};

type Params = Record<string, string | string[] | undefined>;
const all = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const one = (v: string | string[] | undefined) => all(v)[0];

export function readFilters(sp: Params): Filters {
  const sort = one(sp.sort);
  const max = Number.parseInt(one(sp.max) ?? "", 10);
  return {
    brand: all(sp.brand),
    gender: all(sp.gender),
    size: all(sp.size),
    colour: all(sp.colour),
    max: Number.isFinite(max) && max > 0 ? max : null,
    stock: one(sp.stock) === "1",
    sale: one(sp.sale) === "1",
    sort: SORTS.some(([s]) => s === sort) ? (sort as Sort) : "featured",
  };
}

export const PAGE_SIZE = 48;

/** The page number in the URL, from 1. Filters leave it out, so changing one goes back to page 1. */
export function readPage(sp: Params): number {
  const n = Number.parseInt(one(sp.page) ?? "", 10);
  return Number.isFinite(n) && n > 1 ? n : 1;
}

/** One page of a list. A page past the end shows the last one. */
export function paginate<T>(list: T[], page: number, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * size;
  return { items: list.slice(start, start + size), page: current, pages, start };
}

/** Page numbers to link to: first, last and the current page's neighbours; null is a gap. */
export function pageLinks(page: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  let last = 0;
  for (let n = 1; n <= pages; n++) {
    if (n !== 1 && n !== pages && Math.abs(n - page) > 1) continue;
    if (n - last > 1) out.push(null);
    out.push(n);
    last = n;
  }
  return out;
}

export function toQuery(f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams(extra);
  (["brand", "gender", "size", "colour"] as const).forEach((k) => f[k].forEach((v) => p.append(k, v)));
  if (f.max) p.set("max", String(f.max));
  if (f.stock) p.set("stock", "1");
  if (f.sale) p.set("sale", "1");
  if (f.sort !== "featured") p.set("sort", f.sort);
  const s = p.toString();
  return s ? "?" + s : "";
}

export function applyFilters(list: Product[], f: Filters): Product[] {
  return list.filter((p) => {
    if (f.brand.length && !f.brand.includes(p.brand)) return false;
    if (f.gender.length && !f.gender.includes(p.gender ?? "Unisex")) return false;
    if (f.max && p.price > f.max * 100) return false;
    if (f.sale && !p.was) return false;
    if (f.size.length || f.colour.length || f.stock) {
      return p.variants.some(
        (v) =>
          (!f.size.length || f.size.includes(v.size)) &&
          (!f.colour.length || f.colour.includes(v.colour)) &&
          (!f.stock || v.inStock),
      );
    }
    return true;
  });
}

export function sortProducts(list: Product[], sort: Sort): Product[] {
  const l = list.slice();
  if (sort === "price-asc") l.sort((a, b) => a.price - b.price);
  if (sort === "price-desc") l.sort((a, b) => b.price - a.price);
  if (sort === "rating") l.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);
  if (sort === "new") l.sort((a, b) => Number(b.isNew) - Number(a.isNew));
  return l;
}

/** Facet values available in a base list, for the filter panel. */
export function facets(base: Product[]) {
  const brands = new Set<string>(), genders = new Set<string>(), sizes = new Set<string>();
  const colours = new Map<string, string>();
  let maxPrice = 0;
  for (const p of base) {
    brands.add(p.brand);
    genders.add(p.gender ?? "Unisex");
    maxPrice = Math.max(maxPrice, Math.ceil(p.price / 100));
    for (const v of p.variants) {
      sizes.add(v.size);
      colours.set(v.colour, v.hex);
    }
  }
  return {
    brands: [...brands].sort(),
    genders: [...genders].sort(),
    sizes: [...sizes].sort((a, b) => sizeRank(a) - sizeRank(b)),
    colours: [...colours.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    maxPrice,
  };
}
