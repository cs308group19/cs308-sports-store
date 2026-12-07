import type { Role } from "../types/models";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  /** SCRUM-124. Null until the customer gives it at their first checkout or on the profile page. */
  taxId: string | null;
  homeAddress: string | null;
  role: Role;
}

/** Role values exactly as the backend sends them. */
export type ApiRole = "customer" | "product_manager" | "sales_manager" | "support_agent";

/** SCRUM-124. Sign-up asks only for these; the tax ID and home address come later. */
export interface RegisterInput {
  fullName: string;
  email: string;
  password: string;
}
