import { render, screen } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  vi.unstubAllGlobals();
});

const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

it("shows the health result from /health", async () => {
  const fetchMock = vi.fn((url: string) =>
    url === "/health" ? ok({ status: "ok", db: "ok" }) : ok([]),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByText("Status: ok (db: ok)")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith("/health");
});

it("shows an error when the request fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => (url === "/health" ? Promise.reject(new Error("Network down")) : ok([]))),
  );

  render(<App />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Error: Network down");
});

it("shows the bookmarks section on the home page", async () => {
  vi.stubGlobal("fetch", vi.fn((url: string) => (url === "/health" ? ok({ status: "ok", db: "ok" }) : ok([]))));

  render(<App />);

  expect(await screen.findByText("No bookmarks yet.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save bookmark" })).toBeInTheDocument();
});
