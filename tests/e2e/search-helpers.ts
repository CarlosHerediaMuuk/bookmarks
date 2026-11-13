// Shared helpers for the search E2E specs (task 018). Kept in a new file rather than in helpers.ts so the
// existing helpers stay untouched (AC58); they build on helpers.ts.
import type { APIRequestContext } from "@playwright/test";
import type { Bookmark } from "../../contracts/types";
import { createBookmark, setFavorite } from "./helpers";

export type SearchFixture = { A: Bookmark; B: Bookmark; C: Bookmark; D: Bookmark };

/** Fixture titles, for UI assertions; also used to create the fixture. */
export const FIXTURE_TITLES = {
  A: "React hooks guide",
  B: "Pasta recipes",
  C: "100% Rust",
  D: "Weekend reading list",
} as const;

/** The spec's A/B/C/D fixture: POSTed oldest to newest, then D marked as a favorite (PATCH). */
export async function createSearchFixture(request: APIRequestContext): Promise<SearchFixture> {
  const A = await createBookmark(request, { url: "https://react.dev/learn", title: FIXTURE_TITLES.A, tags: ["frontend"] });
  const B = await createBookmark(request, {
    url: "https://cooking.example.com/pasta",
    title: FIXTURE_TITLES.B,
    tags: ["Recipes", "home"],
  });
  const C = await createBookmark(request, { url: "https://example.org/rust_book", title: FIXTURE_TITLES.C, tags: ["work", "reading"] });
  const created = await createBookmark(request, {
    url: "https://blog.example.net/weekend",
    title: FIXTURE_TITLES.D,
    tags: ["Reading"],
  });
  const D = await setFavorite(request, created.id, true);
  return { A, B, C, D };
}
