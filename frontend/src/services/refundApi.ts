import { ApiError, apiFetch, assertCurrentApiUser } from "../lib/api";
import type { StaffReturn } from "../types/returns";

/**
 * SCRUM-46. Every return request, newest first. The page filters by status itself. The account is
 * checked again after the answer, so another account's list is never handed over.
 */
export async function fetchStaffReturns(expectedUserId: string): Promise<StaffReturn[]> {
  const returns = await apiFetch<StaffReturn[]>("/staff/returns", { expectedUserId });
  await assertCurrentApiUser(expectedUserId);
  return returns;
}

const action = (id: string, step: "received" | "approve" | "reject", expectedUserId: string, body?: unknown) =>
  apiFetch<StaffReturn>(`/staff/returns/${encodeURIComponent(id)}/${step}`, {
    method: "POST",
    expectedUserId,
    ...(body === undefined ? {} : { body }),
  });

/** The returned product is back in the store. */
export const markReturnReceived = (id: string, expectedUserId: string) => action(id, "received", expectedUserId);

/** Refunds the price paid, puts the product back in stock and emails the customer. */
export const approveRefund = (id: string, expectedUserId: string) => action(id, "approve", expectedUserId);

/** Refuses the return; the reason is sent to the customer. */
export const rejectReturn = (id: string, reason: string, expectedUserId: string) =>
  action(id, "reject", expectedUserId, { reason });

export function refundErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}
