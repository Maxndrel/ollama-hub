import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toApiError } from "./errors.js";
import { readJsonBody } from "./request-body.js";

const schema = z.object({ text: z.string() });

function post(body: string): Request {
  return new Request("http://localhost/x", { method: "POST", body });
}

describe("readJsonBody", () => {
  it("parses and validates a JSON body", async () => {
    await expect(readJsonBody(post('{"text":"hi"}'), schema, 1000)).resolves.toEqual({
      text: "hi",
    });
  });

  it("rejects invalid JSON with HTTP 400", async () => {
    await expect(readJsonBody(post("{nope"), schema, 1000)).rejects.toMatchObject({
      status: 400,
      code: "invalid_json",
    });
  });

  it("rejects an empty body", async () => {
    await expect(readJsonBody(post(""), schema, 1000)).rejects.toMatchObject({ status: 400 });
  });

  it("stops reading and answers 413 when the body is too large", async () => {
    const big = JSON.stringify({ text: "x".repeat(200) });
    await expect(readJsonBody(post(big), schema, 50)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
  });

  it("surfaces validation failures as HTTP 400", async () => {
    const error = await readJsonBody(post('{"text":5}'), schema, 1000).catch((e: unknown) => e);
    expect(toApiError(error).status).toBe(400);
    expect(toApiError(error).code).toBe("validation_failed");
  });
});
