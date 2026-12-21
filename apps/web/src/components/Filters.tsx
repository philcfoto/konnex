"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { activityName, SORTS, sizeGroups, toQuery, type Filters } from "@/lib/filters";
import { money } from "@/lib/money";
import type { Facet, Facets, Sort } from "@/lib/types";

// One dot per colour family in the filter.
const FAMILY_HEX: Record<string, string> = {
  Black: "#22262a", Blue: "#2f5d8a", Brown: "#8a5a33", Green: "#4f6b3a", Grey: "#8b8d8a", Orange: "#e07b39",
  Pink: "#d06a9a", Purple: "#8a6a8f", Red: "#b3262e", White: "#f7f8f8", Yellow: "#e3c132",
};
const LONG_LIST = 12;

type Key = "brand" | "gender" | "activity" | "size" | "colour";

function Group({ title, k, options, f, toggle }: { title: string; k: Key; options: Facet[]; f: Filters; toggle: (k: Key, v: string) => void }) {
  const [all, setAll] = useState(false);
  // A chosen option stays on show even when other filters leave it with no matches.
  const missing = f[k].filter((v) => !options.some((o) => o.value === v)).map((value) => ({ value, count: 0 }));
  const list = k === "size" ? options : [...missing, ...options];
  if (list.length < 2 && !f[k].length) return null;
  const shown = all ? list : list.filter((o, i) => i < LONG_LIST || f[k].includes(o.value));
  return (
    <div className="fgroup">
      <h4>{title}</h4>
      <div className="opts">
        {shown.map((o) => (
          <button key={o.value} type="button" className={k === "colour" ? "opt swatch" : "opt"} aria-pressed={f[k].includes(o.value)} onClick={() => toggle(k, o.value)}>
            {k === "colour" && <i style={{ background: FAMILY_HEX[o.value] ?? "#c3c9cc" }} />}
            {k === "activity" ? activityName(o.value) : o.value} <small>{o.count.toLocaleString("en-GB")}</small>
          </button>
        ))}
        {!all && shown.length < list.length && <button type="button" className="opt more" onClick={() => setAll(true)}>Show all {list.length}</button>}
      </div>
    </div>
  );
}

function Panel({ f, facets, hideBrands, onChange }: { f: Filters; facets: Facets; hideBrands?: boolean; onChange: (f: Filters) => void }) {
  const toggle = (k: Key, v: string) => onChange({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] });
  const [max, setMax] = useState(f.max ?? facets.maxPrice);
  return (
    <>
      <Group title="Gender" k="gender" options={facets.genders} f={f} toggle={toggle} />
      {sizeGroups(facets.sizes).map((g) => <Group key={g.name} title={g.name} k="size" options={g.sizes} f={f} toggle={toggle} />)}
      <Group title="Colour" k="colour" options={facets.colours} f={f} toggle={toggle} />
      <Group title="Activity" k="activity" options={facets.activities} f={f} toggle={toggle} />
      {!hideBrands && <Group title="Brand" k="brand" options={facets.brands} f={f} toggle={toggle} />}
      <div className="fgroup">
        <h4>Max price: <span>{money(max * 100)}</span></h4>
        <input
          className="range" type="range" min={5} max={facets.maxPrice} step={5} value={max} aria-label="Maximum price in pounds"
          onChange={(e) => setMax(Number(e.target.value))}
          onPointerUp={() => onChange({ ...f, max: max >= facets.maxPrice - 4 ? null : max })}
          onKeyUp={() => onChange({ ...f, max: max >= facets.maxPrice - 4 ? null : max })}
        />
      </div>
      <div className="fgroup">
        <label className="toggle"><input type="checkbox" checked={f.stock} onChange={(e) => onChange({ ...f, stock: e.target.checked })} /> In stock only</label>
        <label className="toggle"><input type="checkbox" checked={f.sale} onChange={(e) => onChange({ ...f, sale: e.target.checked })} /> On sale</label>
      </div>
    </>
  );
}

/** Filter sheet (mobile), sidebar (desktop), sort and active chips. State lives in the URL. */
export function FilterBar({ f, facets, basePath, q, hideBrands, children }: { f: Filters; facets: Facets; basePath: string; q?: string; hideBrands?: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState(f);
  const go = (nf: Filters) => router.push(basePath + toQuery(nf, q ? { q } : {}), { scroll: false });

  useEffect(() => {
    if (!sheet) return;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheet(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
    };
  }, [sheet]);

  const chips: { label: string; next: Filters }[] = [];
  (["gender", "activity", "size", "colour", "brand"] as const).forEach((k) =>
    f[k].forEach((v) => chips.push({ label: k === "activity" ? activityName(v) : v, next: { ...f, [k]: f[k].filter((x) => x !== v) } })),
  );
  if (f.max) chips.push({ label: `Under ${money(f.max * 100)}`, next: { ...f, max: null } });
  if (f.stock) chips.push({ label: "In stock", next: { ...f, stock: false } });
  if (f.sale) chips.push({ label: "On sale", next: { ...f, sale: false } });
  const empty: Filters = { brand: [], gender: [], activity: [], size: [], colour: [], max: null, stock: false, sale: false, sort: f.sort };

  return (
    <>
      <div className="toolbar">
        <button className="btn" type="button" onClick={() => { setDraft(f); setSheet(true); }}>
          Filter{chips.length ? ` (${chips.length})` : ""}
        </button>
        <label className="sr-only" htmlFor="sort">Sort</label>
        <select id="sort" value={f.sort} onChange={(e) => go({ ...f, sort: e.target.value as Sort })}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c) => (
            <button key={c.label} className="chip" type="button" onClick={() => go(c.next)} aria-label={`Remove filter ${c.label}`}>{c.label} ✕</button>
          ))}
        </div>
      )}
      <div className="layout">
        <aside className="filters" aria-label="Filters">
          <Panel key={JSON.stringify(f)} f={f} facets={facets} hideBrands={hideBrands} onChange={go} />
        </aside>
        <div>{children}</div>
      </div>
      {sheet && (
        <>
          <div className="sheet-backdrop" onClick={() => setSheet(false)} />
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Filters">
            <div className="grab" />
            <h3 style={{ margin: "0 0 6px" }}>Filter</h3>
            <Panel key={JSON.stringify(draft)} f={draft} facets={facets} hideBrands={hideBrands} onChange={setDraft} />
            <div className="sheet-foot">
              <button className="btn ghost" type="button" onClick={() => { setSheet(false); go(empty); }}>Clear</button>
              <button className="btn block" type="button" onClick={() => { setSheet(false); go(draft); }}>Show results</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
