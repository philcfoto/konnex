"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function SearchPageBox({ q }: { q: string }) {
  const router = useRouter();
  const [v, setV] = useState(q);
  return (
    <form
      className="search-page"
      role="search"
      style={{ marginTop: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/search?q=${encodeURIComponent(v.trim())}`);
      }}
    >
      <label className="sr-only" htmlFor="q2">Search</label>
      <div className="field">
        <input id="q2" type="search" value={v} onChange={(e) => setV(e.target.value)} placeholder="Search jackets, boots, tents…" autoComplete="off" />
      </div>
    </form>
  );
}
