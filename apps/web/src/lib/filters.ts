import { sizeRank } from "./sizes";
import type { Category, Facet, Sort } from "./types";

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
  activity: string[];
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
    activity: all(sp.activity),
    size: all(sp.size),
    colour: all(sp.colour),
    max: Number.isFinite(max) && max > 0 ? max : null,
    stock: one(sp.stock) === "1",
    sale: one(sp.sale) === "1",
    sort: SORTS.some(([s]) => s === sort) ? (sort as Sort) : "featured",
  };
}

/** The page number in the URL, from 1. Filters leave it out, so changing one goes back to page 1. */
export function readPage(sp: Params): number {
  const n = Number.parseInt(one(sp.page) ?? "", 10);
  return Number.isFinite(n) && n > 1 ? n : 1;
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
  (["brand", "gender", "activity", "size", "colour"] as const).forEach((k) => f[k].forEach((v) => p.append(k, v)));
  if (f.max) p.set("max", String(f.max));
  if (f.stock) p.set("stock", "1");
  if (f.sale) p.set("sale", "1");
  if (f.sort !== "featured") p.set("sort", f.sort);
  const s = p.toString();
  return s ? "?" + s : "";
}

/** "hiking" in the data and URLs, "Hiking" on the page. */
export const activityName = (a: string) => a.charAt(0).toUpperCase() + a.slice(1);

/** Sizes grouped the way shoppers look for them, each group in size order. */
export function sizeGroups(sizes: Facet[]): { name: string; sizes: Facet[] }[] {
  const kind = (s: string) => (/^(UK|Kids) /.test(s) ? "Shoe size" : /^(One size|Regular|Long)$/.test(s) ? "Other sizes" : "Clothing size");
  return ["Clothing size", "Shoe size", "Other sizes"]
    .map((name) => ({ name, sizes: sizes.filter((s) => kind(s.value) === name).sort((a, b) => sizeRank(a.value) - sizeRank(b.value)) }))
    .filter((g) => g.sizes.length);
}

/**
 * The categories one level below `parent` (or the top level), with how many
 * of the current matches each holds. The API counts leaf categories; this
 * adds them up the tree and leaves out empty ones.
 */
export function childCategories(tree: Category[], leaves: Facet[], parent: string | null): { slug: string; name: string; count: number }[] {
  const up = new Map(tree.map((c) => [c.slug, c.parent]));
  const counts = new Map<string, number>();
  for (const l of leaves) for (let s: string | null | undefined = l.value; s; s = up.get(s)) counts.set(s, (counts.get(s) ?? 0) + l.count);
  return tree.filter((c) => c.parent === parent && counts.has(c.slug)).map((c) => ({ slug: c.slug, name: c.name, count: counts.get(c.slug)! }));
}
