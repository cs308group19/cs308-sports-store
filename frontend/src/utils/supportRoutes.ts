/** SCRUM-116. The support pages have their own addresses, so reloads and emailed links work. */
import type { SupportId } from "../services/supportApi";

export const SUPPORT_PATH = "/support/requests";

export interface SupportRoute {
  /** Null for the list. */
  requestId: SupportId | null;
  /** The signed `t` of an emailed link, if the address has one. */
  linkToken: string | null;
}

/** The support page an address names, or null for any other address. */
export function parseSupportPath(pathname: string, search = ""): SupportRoute | null {
  const match = /^\/support\/requests(?:\/([^/]*))?\/?$/.exec(pathname);
  if (!match) return null;
  const [, id] = match;
  if (id === undefined || id === "") return { requestId: null, linkToken: null };
  // A positive whole number; anything else shows the list.
  if (!/^[1-9]\d{0,18}$/.test(id)) return { requestId: null, linkToken: null };
  const token = new URLSearchParams(search).get("t");
  return {
    requestId: Number.isSafeInteger(Number(id)) ? Number(id) : id,
    linkToken: token && token.length <= 100 ? token : null,
  };
}

/** The address of the list, or of one request. A link's token is never put back. */
export function supportPath(requestId: SupportId | null = null): string {
  return requestId === null ? SUPPORT_PATH : `${SUPPORT_PATH}/${requestId}`;
}
