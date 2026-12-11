/** SCRUM-134. Each guide has its own address, so reloads, Back and shared links work. */
import { guideBySlug } from "../content/guides";

export const GUIDES_PATH = "/guides";

/** The slug of the guide an address names, or null for any other address or an unknown guide. */
export function parseGuidePath(pathname: string): string | null {
  const match = /^\/guides\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  return guideBySlug(match[1]) ? match[1] : null;
}

/** The address of one guide. */
export function guidePath(slug: string): string {
  return `${GUIDES_PATH}/${slug}`;
}
