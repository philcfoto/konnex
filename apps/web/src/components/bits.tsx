import { money } from "@/lib/money";

export function Stars({ rating }: { rating: number }) {
  const full = Math.round(rating);
  return (
    <span className="stars">
      <b aria-hidden="true">{"★★★★★".slice(0, full) + "☆☆☆☆☆".slice(0, 5 - full)}</b>
      <span>
        <span className="sr-only">Rated </span>
        {rating.toFixed(1)}
        <span className="sr-only"> out of 5</span>
      </span>
    </span>
  );
}

export function Price({ price, was }: { price: number; was: number | null }) {
  if (was) {
    return (
      <div className="price sale">
        <span className="now">{money(price)}</span>
        <span className="was">
          <span className="sr-only">was </span>
          {money(was)}
        </span>
      </div>
    );
  }
  return <div className="price">{money(price)}</div>;
}
