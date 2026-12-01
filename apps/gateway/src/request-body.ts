import { ApiError } from "./errors.js";

/** Anything with a parse method that throws on bad input, such as a Zod schema. */
export interface BodyParser<T> {
  parse(data: unknown): T;
}

function tooLarge(maxBytes: number): ApiError {
  return new ApiError(
    413,
    "payload_too_large",
    `The request body is larger than ${String(maxBytes)} bytes`,
  );
}

/** Reads the body in chunks and stops as soon as it goes over the limit. */
async function readTextCapped(request: Request, maxBytes: number): Promise<string> {
  const body = request.body;
  if (body === null) {
    return "";
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    for (;;) {
      const chunk: { done: boolean; value?: unknown } = await reader.read();
      if (chunk.done) {
        break;
      }
      if (!(chunk.value instanceof Uint8Array)) {
        throw new ApiError(400, "invalid_body", "The request body could not be read");
      }
      received += chunk.value.byteLength;
      if (received > maxBytes) {
        throw tooLarge(maxBytes);
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // the stream is already finished or errored
    }
  }
  return text;
}

/**
 * Reads, size-limits, JSON-parses and validates a request body.
 * Validation failures throw a ZodError, which the app maps to HTTP 400.
 */
export async function readJsonBody<T>(
  request: Request,
  parser: BodyParser<T>,
  maxBytes: number,
): Promise<T> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    throw tooLarge(maxBytes);
  }
  const text = await readTextCapped(request, maxBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "The request body is not valid JSON");
  }
  return parser.parse(parsed);
}
