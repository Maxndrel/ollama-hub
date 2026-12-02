import { z } from "zod";
import {
  AgentNotFoundError,
  BackendOverloadedError,
  BackendProtocolError,
  BackendUnavailableError,
  ContextTooLargeError,
  ConversationNotFoundError,
  JobTimeoutError,
  ModelNotFoundError,
  QueueClosedError,
  QueueFullError,
  RequestAbortedError,
} from "@hub/core";

export type ApiErrorStatus = 400 | 401 | 404 | 408 | 409 | 413 | 429 | 500 | 502 | 503 | 504;

export class ApiError extends Error {
  public readonly status: ApiErrorStatus;
  public readonly code: string;
  public readonly headers: Readonly<Record<string, string>>;

  public constructor(
    status: ApiErrorStatus,
    code: string,
    message: string,
    headers: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId: string;
  };
}

export function errorBody(error: ApiError, requestId: string): ErrorBody {
  return { error: { code: error.code, message: error.message, requestId } };
}

/**
 * Maps anything thrown inside a request to a safe API error.
 * 5xx messages are deliberately generic: details go to the log, not the client.
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof ModelNotFoundError) {
    return new ApiError(404, "model_not_found", error.message);
  }
  if (error instanceof BackendOverloadedError) {
    return new ApiError(503, "backend_overloaded", "The model server is busy. Try again shortly.", {
      "Retry-After": "5",
    });
  }
  if (error instanceof BackendUnavailableError) {
    return new ApiError(503, "backend_unavailable", "The model server is unreachable.");
  }
  if (error instanceof RequestAbortedError) {
    return new ApiError(408, "request_aborted", "The request was aborted.");
  }
  if (error instanceof BackendProtocolError) {
    return new ApiError(502, "backend_error", "The model server returned an unexpected response.");
  }
  if (error instanceof ConversationNotFoundError) {
    return new ApiError(404, "conversation_not_found", error.message);
  }
  if (error instanceof AgentNotFoundError) {
    return new ApiError(404, "agent_not_found", error.message);
  }
  if (error instanceof ContextTooLargeError) {
    return new ApiError(400, "context_too_large", error.message);
  }
  if (error instanceof QueueFullError) {
    return new ApiError(503, "queue_full", "Too many requests are waiting. Try again shortly.", {
      "Retry-After": "5",
    });
  }
  if (error instanceof QueueClosedError) {
    return new ApiError(503, "shutting_down", "The server is shutting down.");
  }
  if (error instanceof JobTimeoutError) {
    return new ApiError(504, "job_timeout", "The request took too long and was stopped.");
  }
  if (error instanceof z.ZodError) {
    const summary = error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return new ApiError(400, "validation_failed", summary);
  }
  // ValidationError comes from the repository layer; matched by name so the
  // gateway does not depend on where it is declared.
  if (error instanceof Error && error.name === "ValidationError") {
    return new ApiError(400, "validation_failed", error.message);
  }
  return new ApiError(500, "internal_error", "Internal server error");
}

export function describeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { errorName: error.name, errorMessage: error.message, stack: error.stack };
  }
  return { errorMessage: "A non-Error value was thrown" };
}
