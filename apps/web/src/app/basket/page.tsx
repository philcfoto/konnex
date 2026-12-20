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
        data="GET and POST /api/basket: basket and basket_line rows in PostgreSQL"
        cache="Never cached: personal data"
        why="The basket is personal, so the page is a static shell and the basket loads in the browser. Guests get an httpOnly basket cookie; when Cognito arrives in phase 3 it links to the customer so it follows them across devices."
      />
      <BasketView />
    </>
  );
}
