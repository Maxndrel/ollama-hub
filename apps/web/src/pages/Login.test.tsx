// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToken } from "../lib/api";
import { AuthProvider } from "../lib/auth";
import { Login } from "./Login";

function respond(status: number, body: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
}

function renderLogin(): void {
  render(
    <MemoryRouter initialEntries={["/login"]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<p>Home page</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("Login", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("stores the token and moves on when the gateway accepts it", async () => {
    respond(200, { queued: 0, running: 0, concurrency: 1, maxQueued: 4, jobs: [] });
    renderLogin();

    await userEvent.type(screen.getByLabelText("Access token"), "good-token");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText("Home page")).toBeTruthy();
    expect(getToken()).toBe("good-token");
  });

  it("shows an error and stores nothing on a 401", async () => {
    respond(401, { error: { code: "unauthorized", message: "Nope", requestId: "r1" } });
    renderLogin();

    await userEvent.type(screen.getByLabelText("Access token"), "bad-token");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText("That token was not accepted.")).toBeTruthy();
    expect(getToken()).toBeNull();
  });
});
