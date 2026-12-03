// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAmbient, writeAmbient } from "./preferences";

describe("ambient motion preference", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is on by default", () => {
    expect(readAmbient()).toBe(true);
  });

  it("remembers off and then on", () => {
    writeAmbient(false);
    expect(readAmbient()).toBe(false);
    writeAmbient(true);
    expect(readAmbient()).toBe(true);
  });

  it("treats an unknown stored value as on", () => {
    localStorage.setItem("hub.ambient", "banana");
    expect(readAmbient()).toBe(true);
  });

  it("tells listeners when it changes", () => {
    const listener = vi.fn();
    window.addEventListener("hub-preferences", listener);
    writeAmbient(false);
    window.removeEventListener("hub-preferences", listener);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps working when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    writeAmbient(false);
    expect(readAmbient()).toBe(false);
  });
});
