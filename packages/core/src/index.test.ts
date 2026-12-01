import { describe, expect, it } from "vitest";
import { CORE_VERSION, EntityNotFoundError, StorageError, ValidationError } from "./index.js";

describe("@hub/core", () => {
  it("exports the package version and typed errors", () => {
    expect(CORE_VERSION).toBe("0.1.0");
    expect(new ValidationError("bad input").code).toBe("VALIDATION_ERROR");
    expect(new StorageError("db failed").code).toBe("STORAGE_ERROR");
    expect(new EntityNotFoundError("Node", "123").code).toBe("NOT_FOUND");
  });
});
