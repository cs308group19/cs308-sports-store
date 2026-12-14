import type { RegisterInput } from "./types";

/** Accounts are stored with a trimmed, lowercase email (backend RegisterDto does the same). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The message the login form shows when Supabase refuses a sign-in. A wrong email and a wrong
 * password get the same message, so the form never reveals which emails have an account.
 */
export function signInErrorMessage(error: { code?: string; message: string }): string {
  if (error.code === "email_not_confirmed") {
    return "Open the confirmation link in your email before logging in.";
  }
  return error.code === "invalid_credentials" ? "Wrong email or password." : error.message;
}

/**
 * SCRUM-124. The body of POST /api/auth/register: only the name, email and password. The tax ID and
 * home address are asked for at the first checkout or on the profile page.
 */
export function registerInput(form: {
  fullName: string;
  email: string;
  password: string;
}): RegisterInput {
  return {
    fullName: form.fullName.trim(),
    email: normalizeEmail(form.email),
    password: form.password,
  };
}
