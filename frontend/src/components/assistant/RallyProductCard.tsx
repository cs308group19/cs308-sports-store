import { ProductImage } from "../ui/ProductImage";
import type { RallyCard } from "./rallyChat";

/** A product inside one of Rally's messages. The whole card opens the product page. */
export function RallyProductCard({ card, onOpen }: { card: RallyCard; onOpen: () => void }) {
  return (
    <button type="button" className="rally-card" onClick={onOpen}>
      <ProductImage
        src={card.image}
        variants={card.imageVariants}
        fallbackSrc={card.fallbackImage}
        sizes="54px"
        alt=""
        width="54"
        height="54"
      />
      <span className="rally-card-text">
        <b>{card.name}</b>
        <span>{card.meta}</span>
        {card.availableSizes && <span>In stock: {card.availableSizes}</span>}
      </span>
      <span className="rally-card-view">View</span>
    </button>
  );
}
