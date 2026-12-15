import { supabase } from "./supabase";

const API_URL = import.meta.env.VITE_API_URL || "/api";

/** SCRUM-118. A request that gets no answer ends after this long, so no page waits for ever. */
export const REQUEST_TIMEOUT_MS = 15_000;
/** A file (an invoice PDF) may take longer to build and send. */
export const FILE_TIMEOUT_MS = 45_000;
export const TIMEOUT_MESSAGE = "The server is taking too long to answer. Please try again.";
export const OFFLINE_MESSAGE = "Cannot reach the server. Please try again in a moment.";

/**
 * Runs `run` with a signal that aborts after `timeoutMs`. The clock covers the whole answer,
 * including reading its body. A timeout becomes an ApiError with status 0.
 */
async function withTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new ApiError(0, TIMEOUT_MESSAGE);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function assertExpectedUser(expectedUserId: string | undefined, currentUserId: string | undefined): void {
  if (expectedUserId !== undefined && currentUserId !== expectedUserId) {
    throw new ApiError(401, "Your session changed. Please try again.");
  }
}

/** Checks the session again before a private response is shown or downloaded. */
export async function assertCurrentApiUser(expectedUserId: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  assertExpectedUser(expectedUserId, data.session?.user.id);
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) return body.message.join(". ");
    if (body.message) return body.message;
  } catch {
    // The body was not JSON; fall through to the generic message.
  }
  return `Request failed (${response.status})`;
}

/** The file name in a Content-Disposition header, or null when there is none. */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const quoted = /filename="([^"]+)"/i.exec(header);
  if (quoted) return quoted[1];
  const plain = /filename=([^;]+)/i.exec(header);
  return plain ? plain[1].trim() : null;
}

/**
 * Downloads a file from the backend (for example an invoice PDF) with the signed-in user's access
 * token. apiFetch cannot do this: it always reads the answer as JSON.
 */
export async function apiFetchFile(
  path: string,
  options: { expectedUserId?: string } = {},
): Promise<{ blob: Blob; filename: string | null }> {
  const headers: Record<string, string> = {};
  const { data } = await supabase.auth.getSession();
  assertExpectedUser(options.expectedUserId, data.session?.user?.id);
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;

  return withTimeout(FILE_TIMEOUT_MS, async (signal) => {
    let response: Response;
    try {
      response = await fetch(`${API_URL}${path}`, { headers, signal });
    } catch {
      throw new ApiError(0, OFFLINE_MESSAGE);
    }

    if (!response.ok) throw new ApiError(response.status, await errorMessage(response));
    return {
      blob: await response.blob(),
      filename: filenameFromDisposition(response.headers.get("Content-Disposition")),
    };
  });
}

/** Calls the backend. Sends the signed-in user's access token unless `auth` is false. */
export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    expectedUserId?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.auth !== false) {
    const { data } = await supabase.auth.getSession();
    assertExpectedUser(options.expectedUserId, data.session?.user?.id);
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }

  return withTimeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS, async (signal) => {
    let response: Response;
    try {
      response = await fetch(`${API_URL}${path}`, {
        method: options.method ?? "GET",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal,
      });
    } catch {
      throw new ApiError(0, OFFLINE_MESSAGE);
    }

    if (!response.ok) throw new ApiError(response.status, await errorMessage(response));
    return (await response.json()) as T;
  });
}
