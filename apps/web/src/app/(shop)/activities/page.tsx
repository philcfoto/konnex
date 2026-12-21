import type { Metadata } from "next";
import Link from "next/link";
import { ArchInfo } from "@/components/ArchInfo";
import { ProductArt } from "@/components/ProductArt";
import { getNav } from "@/lib/catalogue";
import { activityName } from "@/lib/filters";

export const metadata: Metadata = { title: "Activities" };

const ART: Record<string, [string, string]> = {
  hiking: ["boot", "#8a5a33"], camping: ["tent", "#4f6b3a"], running: ["shoe", "#c9542a"],
  snow: ["goggles", "#2f5d8a"], climbing: ["carabiner", "#b3262e"], travel: ["duffel", "#1f7a80"],
};

export default async function Activities() {
  const { activities } = await getNav();
  return (
    <>
      <ArchInfo route="/activities" mode="static" data="GET /catalogue/nav (cached)" cache="Prerendered at build; refreshed with the catalogue tag" why="A starting point for shoppers who know what they are doing, not what they need." />
      <div className="list-head"><h1>Shop by activity</h1></div>
      <div className="tiles">
        {activities.map((a) => {
          const [shape, hex] = ART[a.value] ?? ["backpack", "#4a5560"];
          return (
            <Link key={a.value} className="tile" href={`/shop?activity=${a.value}`}>
              <ProductArt shape={shape} hex={hex} view={2} />
              <span>{activityName(a.value)}</span>
            </Link>
          );
        })}
      </div>
    </>
  );
}
