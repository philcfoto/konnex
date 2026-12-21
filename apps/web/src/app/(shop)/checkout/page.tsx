import type { Metadata } from "next";
import { ArchInfo } from "@/components/ArchInfo";
import { CheckoutView } from "@/components/CheckoutView";

export const metadata: Metadata = { title: "Checkout" };

export default function CheckoutPage() {
  return (
    <>
      <ArchInfo
        route="/checkout"
        mode="client"
        data="POST /api/checkout creates the order and a Stripe PaymentIntent; the Stripe Payment Element collects the card"
        cache="Never cached"
        why="Card details go straight from the browser to Stripe, so Konnex never sees them (PCI SAQ A). The order is only marked paid when Stripe confirms it, by webhook or by the server fetching the PaymentIntent, never because the browser says so."
      />
      <CheckoutView />
    </>
  );
}
