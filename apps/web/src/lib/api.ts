import { z } from "zod";

const TOKEN_KEY = "hub.token";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function getToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable, nothing to clear
  }
}

let onUnauthorized: () => void = () => undefined;

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

const errorEnvelope = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

/**
 * GET a gateway path and validate the body. `tokenOverride` is used by the login
 * check, where a 401 means "wrong token" and must not trigger the global logout.
 */
export async function apiGet<T>(
  path: string,
  schema: z.ZodType<T>,
  tokenOverride?: string,
): Promise<T> {
  const token = tokenOverride ?? getToken();
  const headers = new Headers();
  if (token !== null) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(path, { headers });
  } catch {
    throw new ApiError(0, "network_error", "Cannot reach the gateway.");
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const parsed = errorEnvelope.safeParse(body);
    const code = parsed.success ? parsed.data.error.code : "http_error";
    const message = parsed.success
      ? parsed.data.error.message
      : `Request failed (${response.status})`;
    if (response.status === 401 && tokenOverride === undefined) {
      clearToken();
      onUnauthorized();
    }
    throw new ApiError(response.status, code, message);
  }

  const data: unknown = await response.json();
  return schema.parse(data);
}
