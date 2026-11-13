import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { Bookmark, NewBookmark } from "../../contracts/types";

export const API_URL = "http://localhost:3001";
export const LEGACY_API_URL = "http://localhost:3002";

/** Deletes every bookmark through the API, so each test starts with an empty shared list. */
export async function deleteAllBookmarks(request: APIRequestContext, apiUrl = API_URL) {
  const res = await request.get(`${apiUrl}/bookmarks`);
  expect(res.status()).toBe(200);
  for (const b of (await res.json()) as Bookmark[]) {
    const del = await request.delete(`${apiUrl}/bookmarks/${b.id}`);
    expect([204, 404]).toContain(del.status());
  }
}

export async function createBookmark(request: APIRequestContext, body: NewBookmark) {
  const res = await request.post(`${API_URL}/bookmarks`, { data: body });
  expect(res.status()).toBe(201);
  return (await res.json()) as Bookmark;
}

/** The A/B/C fixture from the spec (AC16, AC34): A `work` (oldest), B `home`, C `Work, home` (newest). */
export async function createAbcFixture(request: APIRequestContext) {
  await createBookmark(request, { url: "https://a.example/", title: "A", tags: ["work"] });
  await createBookmark(request, { url: "https://b.example/", title: "B", tags: ["home"] });
  await createBookmark(request, { url: "https://c.example/", title: "C", tags: ["Work", "home"] });
}

export function ui(page: Page) {
  const savedList = page.getByRole("list", { name: "Saved bookmarks" });
  const savedHeading = page.getByRole("heading", { name: "Saved" });
  return {
    url: page.getByLabel("URL", { exact: true }),
    title: page.getByLabel("Title", { exact: true }),
    tags: page.getByLabel("Tags", { exact: true }),
    save: page.getByRole("button", { name: "Save bookmark" }),
    savedList,
    /** Bookmark titles in list order (each title is the only link in a list item). */
    titles: savedList.getByRole("link"),
    /**
     * The count shown right after the "Saved" heading. It has no role or label, so this depends on
     * the count being the heading's next sibling element; update it if that markup changes.
     */
    count: savedHeading.locator("xpath=following-sibling::*[1]"),
    /** The "Tag: <tag>" indicator; empty when no filter is active. */
    filterStatus: page.getByRole("status", { name: "Tag filter" }),
    clearFilter: page.getByRole("button", { name: "Clear filter" }),
    tagButton: (tag: string) => page.getByRole("button", { name: `Filter by tag ${tag}`, exact: true }),
    /** The tag buttons on one bookmark, in display order. */
    tagsOf: (title: string) => page.getByRole("list", { name: `Tags for ${title}`, exact: true }).getByRole("button"),
    /** One tag button on one bookmark. */
    tagOn: (title: string, tag: string) =>
      page
        .getByRole("list", { name: `Tags for ${title}`, exact: true })
        .getByRole("button", { name: `Filter by tag ${tag}`, exact: true }),
    anyTagButton: page.getByRole("button", { name: /^Filter by tag / }),
  };
}

export async function addViaForm(page: Page, values: { url: string; title: string; tags?: string }) {
  const f = ui(page);
  await f.url.fill(values.url);
  await f.title.fill(values.title);
  await f.tags.fill(values.tags ?? "");
  await f.save.click();
}

/** Sets a bookmark's favorite state through `PATCH /bookmarks/{id}` and returns the updated bookmark. */
export async function setFavorite(request: APIRequestContext, id: number, favorite: boolean) {
  const res = await request.patch(`${API_URL}/bookmarks/${id}`, { data: { favorite } });
  expect(res.status()).toBe(200);
  return (await res.json()) as Bookmark;
}

/** Creates a bookmark (POST) and, when `favorite` is true, marks it (PATCH), as the UI would. */
export async function seedBookmark(request: APIRequestContext, body: NewBookmark & { favorite?: boolean }) {
  const { favorite, ...newBookmark } = body;
  const created = await createBookmark(request, newBookmark);
  return favorite ? setFavorite(request, created.id, true) : created;
}

/** True for a `GET /bookmarks` list request (with or without a query). */
export function isListGet(r: { method(): string; url(): string }) {
  return r.method() === "GET" && new URL(r.url()).pathname === "/bookmarks";
}

/** True for a `PATCH /bookmarks/{id}` request. */
export function isPatch(r: { method(): string; url(): string }) {
  return r.method() === "PATCH" && /^\/bookmarks\/[^/]+$/.test(new URL(r.url()).pathname);
}

export function favUi(page: Page) {
  return {
    /** The star toggle on one bookmark (accessible name "Favorite <title>"). */
    star: (title: string) => page.getByRole("button", { name: `Favorite ${title}`, exact: true }),
    /** Every star button. "Favorites only" does not match: it has no space after "Favorite". */
    anyStar: page.getByRole("button", { name: /^Favorite / }),
    favoritesOnly: page.getByRole("button", { name: "Favorites only", exact: true }),
    loading: page.getByText("Loading bookmarks…", { exact: true }),
    favoritesEmpty: page.getByText("No favorite bookmarks yet.", { exact: true }),
    favoritesHint: page.getByText("Star a bookmark to see it here.", { exact: true }),
    noBookmarks: page.getByText("No bookmarks yet.", { exact: true }),
    favoriteAlert: page.getByRole("alert").filter({ hasText: /^Could not update favorite: / }),
    loadAlert: page.getByRole("alert").filter({ hasText: /^Could not load bookmarks: / }),
  };
}
