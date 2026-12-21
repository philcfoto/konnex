import Link from "next/link";
import { pageLinks, toQuery, type Filters } from "@/lib/filters";

/** Page links under a product grid. Plain links, so every page can be crawled and shared. */
export function Pagination({ page, pages, f, basePath, q }: { page: number; pages: number; f: Filters; basePath: string; q?: string }) {
  if (pages < 2) return null;
  const href = (n: number) => basePath + toQuery(f, { ...(q ? { q } : {}), ...(n > 1 ? { page: String(n) } : {}) });
  return (
    <nav className="pager" aria-label="Pages">
      {page > 1 && <Link href={href(page - 1)} rel="prev">Previous</Link>}
      {pageLinks(page, pages).map((n, i) =>
        n === null ? (
          <span key={`gap-${i}`} aria-hidden="true">…</span>
        ) : (
          <Link key={n} href={href(n)} aria-label={`Page ${n}`} aria-current={n === page ? "page" : undefined}>{n}</Link>
        ),
      )}
      {page < pages && <Link href={href(page + 1)} rel="next">Next</Link>}
    </nav>
  );
}
