import Link from "next/link";
import { ShopChrome } from "@/components/ShopChrome";

export default function NotFound() {
  return (
    <ShopChrome>
      <div className="empty">
        <h1 className="page-title">Page not found</h1>
        <p>That page has gone walkabout.</p>
        <Link className="btn" href="/shop">Browse the shop</Link>
      </div>
    </ShopChrome>
  );
}
