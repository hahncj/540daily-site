import { Link } from "react-router";
import { publicationPath, type PublicationListItem } from "../../server/core/publications";
import { formatDate, isoString, previewSummary } from "./format";

type Item = Pick<PublicationListItem, "id" | "type" | "title" | "summary" | "publishedAt" | "category">;

/** Summaries here are a quick read: about two lines. */
const TOP_SUMMARY_LENGTH = 160;

/**
 * The home page's Top stories: built live from published items (high importance first, then newest,
 * a few per category), so a new publish shows on the next page load. Hidden when nothing qualifies.
 */
export function TopStories({ items }: { items: readonly Item[] }) {
  if (items.length === 0) return null;
  return (
    <section className="top-stories" aria-labelledby="top-stories-title">
      <h2 id="top-stories-title" className="top-stories__title">
        Top stories
      </h2>
      <ol className="top-stories__list">
        {items.map((item) => (
          <li key={item.id} className="top-story">
            <p className="top-story__meta">
              <Link to={`/categories/${item.category.slug}`}>{item.category.name}</Link>
              {item.publishedAt ? (
                <>
                  {" · "}
                  <time dateTime={isoString(item.publishedAt)}>{formatDate(item.publishedAt)}</time>
                </>
              ) : null}
            </p>
            <h3 className="top-story__title">
              <Link to={publicationPath(item)}>{item.title}</Link>
            </h3>
            <p className="top-story__summary">{previewSummary(item.summary, TOP_SUMMARY_LENGTH)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
