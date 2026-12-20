const SIZE_ORDER = ["XS", "S", "S/M", "M", "M/L", "L", "XL", "XXL", "Regular", "Long", "One size"];

/** Sort key for sizes: letter sizes first, then UK shoe sizes numerically. */
export function sizeRank(s: string): number {
  const i = SIZE_ORDER.indexOf(s);
  if (i >= 0) return i;
  const n = parseFloat(s.replace("UK ", ""));
  return Number.isNaN(n) ? 99 : 20 + n;
}

export function uniqueColours<T extends { colour: string }>(variants: T[]): T[] {
  const seen = new Set<string>();
  return variants.filter((v) => (seen.has(v.colour) ? false : (seen.add(v.colour), true)));
}
