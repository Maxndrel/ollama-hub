import { describe, expect, it } from "vitest";
import { ContextTooLargeError, JobTimeoutError, QueueClosedError, QueueFullError } from "@hub/core";
import { toApiError } from "./errors.js";

describe("toApiError for queue and context errors", () => {
  it.each([
    {
      name: "a message that is too large",
      error: new ContextTooLargeError(500, 100),
      status: 400,
      code: "context_too_large",
    },
    { name: "a full queue", error: new QueueFullError(8), status: 503, code: "queue_full" },
    { name: "a closed queue", error: new QueueClosedError(), status: 503, code: "shutting_down" },
    {
      name: "a job timeout",
      error: new JobTimeoutError("job-1", 1000),
      status: 504,
      code: "job_timeout",
    },
  ])("maps $name to HTTP $status", ({ error, status, code }) => {
    const mapped = toApiError(error);
    expect(mapped.status).toBe(status);
    expect(mapped.code).toBe(code);
  });

  it("asks clients to retry when the queue is full", () => {
    expect(toApiError(new QueueFullError(8)).headers["Retry-After"]).toBe("5");
  });
});
