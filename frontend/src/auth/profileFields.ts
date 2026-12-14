import type { SessionUser } from "./types";

/**
 * SCRUM-124. The tax ID and home address rules, the same as the backend's ProfileDetailsDto
 * (backend/src/auth/dto/profile-details.dto.ts), so the forms can say what is wrong before a request.
 */
export const TAX_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 -]*$/;

export function taxIdProblem(value: string): string | null {
  const taxId = value.trim();
  if (!taxId) return "Enter your tax ID.";
  if (taxId.length < 5 || taxId.length > 32) return "A tax ID is 5 to 32 characters long.";
  if (!TAX_ID_PATTERN.test(taxId)) {
    return "A tax ID may only contain letters, digits, spaces and hyphens.";
  }
  return null;
}

export function homeAddressProblem(value: string): string | null {
  const address = value.trim();
  if (!address) return "Enter your home address.";
  if (address.length < 5 || address.length > 500) {
    return "A home address is 5 to 500 characters long.";
  }
  return null;
}

/** What PATCH /api/auth/me accepts. A field that is left out keeps its saved value. */
export interface ProfileDetailsUpdate {
  taxId?: string;
  homeAddress?: string;
}

export type ProfileEdit =
  | { ok: true; changes: ProfileDetailsUpdate }
  | { ok: false; error: string };

/**
 * Compares the edit form with the saved profile and returns only the fields that changed, trimmed.
 * A saved value cannot be cleared (the backend has no "remove"), and a field that was never set
 * may stay empty.
 */
export function profileEdit(
  saved: Pick<SessionUser, "taxId" | "homeAddress">,
  form: { taxId: string; homeAddress: string },
): ProfileEdit {
  const changes: ProfileDetailsUpdate = {};
  const fields = [
    ["taxId", taxIdProblem],
    ["homeAddress", homeAddressProblem],
  ] as const;

  for (const [field, problem] of fields) {
    const next = form[field].trim();
    const before = saved[field]?.trim() ?? "";
    if (next === before) continue;
    const error = problem(next);
    if (error) return { ok: false, error };
    changes[field] = next;
  }
  return { ok: true, changes };
}

/** "Tax ID" and "Home address" as the profile page shows them, with a message when empty. */
export function shownOrEmpty(value: string | null, empty: string): string {
  const shown = value?.trim();
  return shown ? shown : empty;
}
