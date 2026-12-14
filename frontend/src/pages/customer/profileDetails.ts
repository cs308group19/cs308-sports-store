import { shownOrEmpty } from "../../auth/profileFields";
import type { SessionUser } from "../../auth/types";

export interface ProfileDetails {
  initials: string;
  name: string;
  email: string;
  taxId: string;
  address: string;
}

export const NO_TAX_ID = "No tax ID on file";
export const NO_HOME_ADDRESS = "No home address on file";

/** "Jamie Taylor" -> "JT", "Cher" -> "C". Falls back to the email's first letter. */
export function initialsOf(name: string, email: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1
      ? parts[0][0] + parts[parts.length - 1][0]
      : (parts[0]?.[0] ?? email.trim()[0] ?? "?");
  return letters.toLocaleUpperCase("tr-TR");
}

/**
 * SCRUM-43/65 and SCRUM-124. What the profile page shows, taken only from the signed-in user that
 * GET /api/auth/me returned. Nothing here comes from sample data.
 */
export function profileDetails(user: SessionUser): ProfileDetails {
  return {
    initials: initialsOf(user.name, user.email),
    name: user.name,
    email: user.email,
    // SCRUM-124. Both are empty after sign-up until the first order or a profile edit.
    taxId: shownOrEmpty(user.taxId, NO_TAX_ID),
    address: shownOrEmpty(user.homeAddress, NO_HOME_ADDRESS),
  };
}

/**
 * SCRUM-132. Class for a profile value that may be blank. "missing" rather than "empty", so it
 * does not pick up the generic .empty rule (centred, 60px padding) meant for empty pages.
 */
export function detailClass(value: string | null | undefined): string | undefined {
  return value?.trim() ? undefined : "missing";
}
