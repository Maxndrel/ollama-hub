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
      : `Request failed (${String(response.status)})`;
    if (response.status === 401 && tokenOverride === undefined) {
      clearToken();
      onUnauthorized();
    }
    throw new ApiError(response.status, code, message);
  }

  const data: unknown = await response.json();
  return schema.parse(data);
}

export function authHeaders(json = false): Headers {
  const headers = new Headers();
  const token = getToken();
  if (token !== null) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (json) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

/** fetch that throws ApiError on any non-2xx and handles the global 401 logout. */
export async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === "AbortError") {
      throw caught;
    }
    throw new ApiError(0, "network_error", "Cannot reach the gateway.");
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const parsed = errorEnvelope.safeParse(body);
    const code = parsed.success ? parsed.data.error.code : "http_error";
    const message = parsed.success
      ? parsed.data.error.message
      : `Request failed (${String(response.status)})`;
    if (response.status === 401) {
      clearToken();
      onUnauthorized();
    }
    throw new ApiError(response.status, code, message);
  }
  return response;
}

export async function apiJson<T>(
  method: "POST" | "PUT" | "PATCH",
  path: string,
  body: unknown,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await rawFetch(path, {
    method,
    headers: authHeaders(true),
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json();
  return schema.parse(data);
}

export async function apiDelete(path: string): Promise<void> {
  await rawFetch(path, { method: "DELETE", headers: authHeaders() });
}
