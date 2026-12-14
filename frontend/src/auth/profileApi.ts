import { apiFetch } from "../lib/api";
import type { ProfileDetailsUpdate } from "./profileFields";
import { roleFromApi } from "./roles";
import type { ApiRole, SessionUser } from "./types";

/** GET and PATCH /api/auth/me (backend/src/auth/auth.service.ts). */
export interface MeResponse {
  id: string;
  email: string;
  fullName: string;
  taxId: string | null;
  homeAddress: string | null;
  role: ApiRole;
}

export function toSessionUser(me: MeResponse): SessionUser {
  return {
    id: me.id,
    name: me.fullName,
    email: me.email,
    taxId: me.taxId ?? null,
    homeAddress: me.homeAddress ?? null,
    role: roleFromApi(me.role),
  };
}

export async function fetchCurrentUser(): Promise<SessionUser> {
  return toSessionUser(await apiFetch<MeResponse>("/auth/me"));
}

/**
 * SCRUM-124. Saves the tax ID and/or home address of the signed-in customer and returns the
 * updated profile. `expectedUserId` stops the save if another account signed in meanwhile.
 */
export async function saveProfileDetails(
  changes: ProfileDetailsUpdate,
  expectedUserId: string,
): Promise<SessionUser> {
  const me = await apiFetch<MeResponse>("/auth/me", {
    method: "PATCH",
    body: changes,
    expectedUserId,
  });
  return toSessionUser(me);
}
