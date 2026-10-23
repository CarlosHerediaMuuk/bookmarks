import { render, screen } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows the health result from /health", async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    json: () => Promise.resolve({ status: "ok", db: "ok" }),
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<App />);

  expect(await screen.findByText("Status: ok (db: ok)")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith("/health");
});

it("shows an error when the request fails", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

  render(<App />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Error: Network down");
});
