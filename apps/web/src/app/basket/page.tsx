import type { Metadata } from "next";
import { ArchInfo } from "@/components/ArchInfo";
import { BasketView } from "@/components/BasketView";

export const metadata: Metadata = { title: "Basket" };

export default function BasketPage() {
  return (
    <>
      <ArchInfo
        route="/basket"
        mode="client"
        data="GET and POST /api/basket -> Konnex API /basket: basket and basket_line rows in PostgreSQL"
        cache="Never cached: personal data"
        why="The basket is personal, so the page is a static shell and the basket loads in the browser. Guests get an httpOnly basket cookie; the basket lives in PostgreSQL behind the API (data function in the VPC)."
      />
      <BasketView />
    </>
  );
}
