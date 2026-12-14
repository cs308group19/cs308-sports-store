import { money } from "../../utils/format";
import { formatDiscount } from "../../utils/invoiceFormat";

export function DiscountDetails({
  listPrice,
  discountRate,
}: {
  listPrice?: number;
  discountRate?: number;
}) {
  if (listPrice == null || discountRate == null || discountRate <= 0) return null;

  return (
    <span className="line-discount">
      <s><span className="sr-only">Original unit price </span>{money(listPrice)}</s>
      <span className="saving">{formatDiscount(discountRate)} off</span>
    </span>
  );
}
