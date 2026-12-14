import { guides } from "../../content/guides";
import { useReveal } from "../../hooks/useReveal";
import { SectionTitle } from "./SectionTitle";

/** SCRUM-134. The home page guides. Each card opens its own guide page. */
export function GuidesSection({ openGuide }: { openGuide: (slug: string) => void }) {
  const reveal = useReveal();

  return (
    <section id="guides" tabIndex={-1} className="home-section journal">
      <SectionTitle title="Read before you run." reveal={reveal} />
      <div className="journal-grid">
        {guides.map((guide, index) => (
          <div key={guide.slug} ref={reveal} style={{ "--delay": `${index * 120}ms` } as React.CSSProperties}>
            <button className="journal-card" onClick={() => openGuide(guide.slug)}>
              <span className="journal-photo">
                <img src={guide.image} alt="" width="1600" height="1067" loading="lazy" />
                <span className="journal-tag">{guide.tag}</span>
              </span>
              <b>{guide.title}</b>
              <small>{`${guide.readTime} · Guide`}</small>
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
