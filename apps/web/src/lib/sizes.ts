const SIZE_ORDER = ["XS", "S", "S/M", "M", "M/L", "L", "XL", "XXL", "Regular", "Long", "One size"];
// Numbered sizes sort after the letters, in this order of prefix, then by number.
const PREFIXES = ["Size ", "W", "Age ", "Kids ", "UK "];

/** Sort key for sizes: letters, then women's and waist sizes, ages, and shoe sizes. */
export function sizeRank(s: string): number {
  const i = SIZE_ORDER.indexOf(s);
  if (i >= 0) return i;
  const k = PREFIXES.findIndex((p) => s.startsWith(p));
  const n = k < 0 ? NaN : parseFloat(s.slice(PREFIXES[k].length));
  return Number.isNaN(n) ? 999 : 20 + k * 50 + n;
}

export function uniqueColours<T extends { colour: string }>(variants: T[]): T[] {
  const seen = new Set<string>();
  return variants.filter((v) => (seen.has(v.colour) ? false : (seen.add(v.colour), true)));
}
