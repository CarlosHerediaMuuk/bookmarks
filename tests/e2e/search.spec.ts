// UI end-to-end tests for specs/search.md (task 018), against the real server and SQLite.
// State: every test starts from an empty list (beforeEach deletes all bookmarks through the API); the
// A/B/C/D fixture is seeded through the API (POST, then PATCH D) before the page loads.
// Tests run serially (workers: 1). API ACs (AC1 to AC23) are in search-api.spec.ts.
// Locators use roles and accessible names only; status regions are always looked up by name (D23).
// Negative timing checks ("no request is sent") wait past the 300 ms debounce with a fixed margin.
import { expect, test, type Page, type Request } from "@playwright/test";
import { addViaForm, deleteAllBookmarks, favUi, isListGet, seedBookmark, ui } from "./helpers";
import { FIXTURE_TITLES, createSearchFixture } from "./search-helpers";

const DEBOUNCE_MS = 300;
/** How long to wait to be sure a debounced request would have been sent. */
const PAST_DEBOUNCE_MS = DEBOUNCE_MS + 400;
const ALL = [FIXTURE_TITLES.D, FIXTURE_TITLES.C, FIXTURE_TITLES.B, FIXTURE_TITLES.A];

function sui(page: Page) {
  return {
    box: page.getByRole("searchbox", { name: "Search bookmarks", exact: true }),
    landmark: page.getByRole("search"),
    clear: page.getByRole("button", { name: "Clear search", exact: true }),
    status: page.getByRole("status", { name: "Search results", exact: true }),
    noMatch: (q: string) => page.getByText(`No bookmarks match “${q}”.`, { exact: true }),
    hint: page.getByText("Try a different search, or clear it.", { exact: true }),
  };
}

/** Collects the GET /bookmarks requests the page sends from now on. */
function recordListGets(page: Page) {
  const gets: Request[] = [];
  page.on("request", (r) => {
    if (isListGet(r)) gets.push(r);
  });
  return gets;
}

const params = (r: { url(): string }) => new URL(r.url()).searchParams;
const searchOf = (r: { url(): string }) => params(r).get("search");
const isSearchGet = (r: Request) => isListGet(r) && params(r).has("search");

/** Gates created by the current test; afterEach releases them so a failed test leaves no route hanging. */
const openGates: Array<() => void> = [];

/** A gate for page.route: requests wait until `release()` is called. */
function gate() {
  let release!: () => void;
  const opened = new Promise<void>((r) => (release = r));
  openGates.push(release);
  return { opened, release };
}

async function open(page: Page, titles: string[]) {
  await page.goto("/");
  if (titles.length) await expect(ui(page).titles).toHaveText(titles);
  else await expect(favUi(page).loading).toHaveCount(0);
}

/** Types `q` into the box, presses Enter and waits for that search's response. */
async function searchFor(page: Page, q: string) {
  const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === q.trim());
  await sui(page).box.fill(q);
  await sui(page).box.press("Enter");
  return response;
}

/** Waits for the next list response matching `pred` while running `action`. */
async function withListResponse(page: Page, pred: (p: URLSearchParams) => boolean, action: () => Promise<void>) {
  const response = page.waitForResponse((r) => isListGet(r.request()) && pred(params(r)));
  await action();
  return response;
}

const tick = (page: Page) => page.waitForTimeout(PAST_DEBOUNCE_MS);

test.describe("search UI", () => {
  test.beforeEach(async ({ request }) => {
    await deleteAllBookmarks(request);
  });

  test.afterEach(async ({ page }) => {
    for (const release of openGates.splice(0)) release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  // ---------- Box and states ----------

  test("AC24: the search box has its name, placeholder and type, sits in a search landmark between the Saved header and the tag indicator", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);

    await expect(s.box).toBeVisible();
    await expect(s.box).toHaveAttribute("type", "search");
    await expect(s.box).toHaveAttribute("placeholder", "Search titles, URLs and tags");
    await expect(s.box).toHaveValue("");
    await expect(s.landmark).toHaveCount(1);
    await expect(s.landmark.getByRole("searchbox", { name: "Search bookmarks" })).toHaveCount(1);
    await expect(s.clear).toHaveCount(0);

    // DOM order: "Saved" heading, then the search landmark, then the "Tag filter" status region.
    const order = await page.evaluate(() => {
      const heading = [...document.querySelectorAll("h2")].find((h) => h.textContent?.trim() === "Saved")!;
      const landmark = document.querySelector('[role="search"]')!;
      const tagStatus = document.querySelector('[role="status"][aria-label="Tag filter"]')!;
      const after = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { landmarkAfterHeading: after(heading, landmark), tagAfterLandmark: after(landmark, tagStatus) };
    });
    expect(order).toEqual({ landmarkAfterHeading: true, tagAfterLandmark: true });
    // Visually too: below the heading.
    const headingBox = (await page.getByRole("heading", { name: "Saved" }).boundingBox())!;
    const searchBox = (await s.box.boundingBox())!;
    expect(searchBox.y).toBeGreaterThanOrEqual(headingBox.y + headingBox.height);
  });

  test("AC25: the search box is shown and enabled while the first list request is pending, and a search replaces it", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    const s = sui(page);
    const held = gate();
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        // Hold only the first, unfiltered load.
        if (!isListGet(route.request()) || params(route.request()).has("search")) return route.fallback();
        await held.opened;
        await route.continue();
      },
    );

    await page.goto("/");
    await expect(favUi(page).loading).toBeVisible();
    await expect(s.box).toBeVisible();
    await expect(s.box).toBeEnabled();
    await expect(s.box).toBeEditable();

    // Typing while the first load is in flight: the search request replaces it.
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    const firstLoad = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    held.release();
    await firstLoad;
    await page.waitForTimeout(200);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");
  });

  test("AC25: the search box is shown and enabled when the first list request fails", async ({ page }) => {
    await createSearchFixture(page.request);
    const s = sui(page);
    await page.route(
      (url) => url.pathname === "/bookmarks",
      (route) =>
        isListGet(route.request())
          ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
          : route.fallback(),
    );

    await page.goto("/");
    await expect(favUi(page).loadAlert).toBeVisible();
    await expect(s.box).toBeVisible();
    await expect(s.box).toBeEnabled();
    await expect(s.box).toBeEditable();
  });

  test("AC25: the search box is shown and enabled when there are no bookmarks", async ({ page }) => {
    await open(page, []);
    await expect(favUi(page).noBookmarks).toBeVisible();
    await expect(sui(page).box).toBeVisible();
    await expect(sui(page).box).toBeEnabled();
    await expect(sui(page).box).toBeEditable();
  });

  test("AC28: `react` shows only A with count 1 and status text; `read` shows D, C with count 2", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const s = sui(page);
    await expect(s.status).toHaveText("");

    await searchFor(page, "react");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(f.count).toHaveText("1");
    await expect(s.status).toHaveText("1 result for “react”");

    await searchFor(page, "read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(f.count).toHaveText("2");
    await expect(s.status).toHaveText("2 results for “read”");
  });

  test("AC29: while a search request is pending, loading text shows, the box keeps value and focus, no status text", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const held = gate();
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isSearchGet(route.request())) return route.fallback();
        await held.opened;
        await route.continue();
      },
    );

    await s.box.click();
    const sent = page.waitForRequest((r) => isListGet(r) && searchOf(r) === "react");
    await s.box.pressSequentially("react");
    await sent;
    await expect(favUi(page).loading).toBeVisible();
    await expect(ui(page).titles).toHaveCount(0);
    await expect(s.box).toHaveValue("react");
    await expect(s.box).toBeFocused();
    await expect(s.status).toHaveText("");

    held.release();
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");
    await expect(s.box).toBeFocused();
  });

  test("AC30: a 500 shows the load alert, keeps value, focus and Clear search; editing the query retries", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const load = favUi(page);
    let fail = true;
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isSearchGet(route.request()) || !fail) return route.fallback();
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      },
    );

    await s.box.click();
    await searchFor(page, "react");
    await expect(load.loadAlert).toHaveText("Could not load bookmarks: Request failed (500)");
    await expect(s.box).toHaveValue("react");
    await expect(s.box).toBeFocused();
    await expect(s.clear).toBeVisible();
    await expect(s.status).toHaveText("");
    await expect(ui(page).titles).toHaveCount(0);

    // Edit the query: a new request is sent and its result shown.
    fail = false;
    const retried = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "reac");
    await s.box.press("Backspace");
    expect((await retried).status()).toBe(200);
    await expect(load.loadAlert).toHaveCount(0);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “reac”");
    await expect(s.box).toBeFocused();
  });

  test("AC30: a network error shows the load alert; Clear search retries and shows the full list", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const load = favUi(page);
    let fail = true;
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isListGet(route.request()) || !fail) return route.fallback();
        await route.abort("failed");
      },
    );

    await s.box.click();
    const failed = page.waitForEvent("requestfailed", (r) => isListGet(r) && searchOf(r) === "react");
    await s.box.fill("react");
    await s.box.press("Enter");
    await failed;
    await expect(load.loadAlert).toHaveText(/^Could not load bookmarks: .+/);
    await expect(s.box).toHaveValue("react");
    await expect(s.box).toBeFocused();
    await expect(s.clear).toBeVisible();

    fail = false;
    const retried = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await s.clear.click();
    expect((await retried).status()).toBe(200);
    await expect(load.loadAlert).toHaveCount(0);
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.box).toHaveValue("");
    await expect(s.box).toBeFocused();
  });

  test("AC30: D24 after a failure, retyping the same trimmed query and pressing Enter with the same text each send a new request", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const load = favUi(page);
    let fail = true;
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isSearchGet(route.request()) || !fail) return route.fallback();
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      },
    );
    const gets = recordListGets(page);

    await s.box.click();
    await searchFor(page, "react");
    await expect(load.loadAlert).toBeVisible();
    expect(gets.map(searchOf)).toEqual(["react"]);

    // Retype to the same trimmed query (a trailing space): the debounce sends a new request (D24).
    const retyped = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    await s.box.press("End");
    await s.box.press("Space");
    await retyped;
    await expect(load.loadAlert).toBeVisible();
    await expect(s.box).toHaveValue("react ");
    expect(gets.map(searchOf)).toEqual(["react", "react"]);

    // Enter with the same text after that failure: another request, which now succeeds.
    fail = false;
    const entered = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    await s.box.press("Enter");
    expect((await entered).status()).toBe(200);
    await expect(load.loadAlert).toHaveCount(0);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");
    await tick(page);
    // Exactly three requests, all for `react`; no extra debounce request after the success.
    expect(gets.map(searchOf)).toEqual(["react", "react", "react"]);
    await expect(s.box).toBeFocused();
  });

  test("AC31: no match shows the search empty state, hint and status text, and no Saved count", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);

    await searchFor(page, "zzz");
    await expect(s.noMatch("zzz")).toBeVisible();
    await expect(s.hint).toBeVisible();
    await expect(s.status).toHaveText("No results for “zzz”");
    await expect(ui(page).titles).toHaveCount(0);
    // No count: the element right after the "Saved" heading is no longer a number.
    await expect(ui(page).count).not.toHaveText(/^\d+$/);
    await expect(ui(page).count).toHaveAccessibleName("Favorites only");
    await expect(favUi(page).noBookmarks).toHaveCount(0);
  });

  test("AC32: with no bookmarks at all, searching `zzz` shows the search empty state, not No bookmarks yet", async ({
    page,
  }) => {
    await open(page, []);
    await expect(favUi(page).noBookmarks).toBeVisible();

    await searchFor(page, "zzz");
    await expect(sui(page).noMatch("zzz")).toBeVisible();
    await expect(sui(page).hint).toBeVisible();
    await expect(favUi(page).noBookmarks).toHaveCount(0);
    await expect(page.getByText("Save your first link above.", { exact: true })).toHaveCount(0);
  });

  test("AC33: with tag work and Favorites only on, a search with no match shows only the search empty state", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const fav = favUi(page);

    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await fav.favoritesOnly.click();
    await expect(page.getByText("No favorite bookmarks tagged “work”.", { exact: true })).toBeVisible();

    const response = await searchFor(page, "zzz");
    expect(params(response).get("tag")).toBe("work");
    expect(params(response).get("favorite")).toBe("true");
    await expect(sui(page).noMatch("zzz")).toBeVisible();
    for (const text of [
      "No bookmarks tagged “work”.",
      "No favorite bookmarks yet.",
      "No favorite bookmarks tagged “work”.",
      "No bookmarks yet.",
    ]) {
      await expect(page.getByText(text, { exact: true }), text).toHaveCount(0);
    }
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(fav.favoritesOnly).toBeVisible();
    await expect(fav.favoritesOnly).toHaveAttribute("aria-pressed", "true");
  });

  // ---------- Timing ----------

  test("AC26: typing `rea` with gaps under 300 ms sends no request while typing and one request 300 ms after", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const gets = recordListGets(page);
    const sentAt: number[] = [];
    page.on("request", (r) => {
      if (isListGet(r)) sentAt.push(Date.now());
    });

    await s.box.click();
    // `r` and `e` 120 ms apart, then `a` 120 ms later; `lastKeyAt` is taken just before the last keystroke.
    await s.box.pressSequentially("re", { delay: 120 });
    const lastKeyAt = Date.now();
    await s.box.press("a");
    expect(gets).toHaveLength(0);

    await expect.poll(() => gets.length).toBe(1);
    expect(searchOf(gets[0])).toBe("rea");
    // Sent about 300 ms after the last keystroke, not during typing (lower bound allows for timer slop).
    expect(sentAt[0] - lastKeyAt).toBeGreaterThanOrEqual(DEBOUNCE_MS - 50);
    // ...and not much later than that.
    expect(sentAt[0] - lastKeyAt).toBeLessThan(DEBOUNCE_MS + 700);
    await tick(page);
    expect(gets.map(searchOf)).toEqual(["rea"]);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C, FIXTURE_TITLES.A]);
  });

  test("AC27: Enter before the pause sends the search at once, once; no reload and no form submit", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const gets = recordListGets(page);
    const posts: Request[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(r);
    });
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    const urlBefore = page.url();

    await s.box.click();
    await s.box.fill("react");
    let sentAt = 0;
    const sent = page.waitForRequest((r) => {
      const match = isListGet(r) && searchOf(r) === "react";
      if (match) sentAt = Date.now();
      return match;
    });
    const enterAt = Date.now();
    await s.box.press("Enter");
    await sent;
    // Sent at once on Enter, well before a 300 ms pause would have ended.
    expect(sentAt - enterAt).toBeLessThan(DEBOUNCE_MS - 100);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);

    await tick(page);
    expect(gets.map(searchOf)).toEqual(["react"]);
    expect(posts).toHaveLength(0);
    expect(navigations).toBe(0);
    expect(page.url()).toBe(urlBefore);
    // The add form was not submitted (no field errors appeared).
    await expect(ui(page).url).not.toHaveAttribute("aria-invalid", "true");
    await expect(ui(page).title).not.toHaveAttribute("aria-invalid", "true");
  });

  test("AC36: deleting all the text sends one request without a search after the pause and shows the full list", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    const gets = recordListGets(page);
    const sentAt: number[] = [];
    page.on("request", (r) => {
      if (isListGet(r)) sentAt.push(Date.now());
    });

    const clearedAt = Date.now();
    await s.box.fill("");
    expect(gets).toHaveLength(0);
    await expect.poll(() => gets.length).toBe(1);
    expect(params(gets[0]).has("search")).toBe(false);
    // Sent after the 300 ms pause, not at once (unlike Clear search or Escape).
    expect(sentAt[0] - clearedAt).toBeGreaterThanOrEqual(DEBOUNCE_MS - 50);
    expect(sentAt[0] - clearedAt).toBeLessThan(DEBOUNCE_MS + 700);
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.status).toHaveText("");
    await tick(page);
    expect(gets).toHaveLength(1);
  });

  test("AC37: typing only spaces sends no request and shows no status text", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const gets = recordListGets(page);

    await s.box.click();
    await s.box.pressSequentially("   ", { delay: 50 });
    await tick(page);
    await s.box.press("Enter");
    await tick(page);
    expect(gets).toHaveLength(0);
    await expect(s.status).toHaveText("");
    await expect(ui(page).titles).toHaveText(ALL);
  });

  test("AC38: adding a trailing space to `react` sends no new request and the results stay", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    const gets = recordListGets(page);

    await s.box.press("End");
    await s.box.press("Space");
    await expect(s.box).toHaveValue("react ");
    await tick(page);
    await s.box.press("Enter");
    await tick(page);
    expect(gets).toHaveLength(0);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");
  });

  test("AC39: a late response for `rea` arriving after `react` is ignored", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const held = gate();
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isListGet(route.request()) || searchOf(route.request()) !== "rea") return route.fallback();
        await held.opened;
        await route.continue();
      },
    );

    await s.box.click();
    const reaSent = page.waitForRequest((r) => isListGet(r) && searchOf(r) === "rea");
    await s.box.pressSequentially("rea");
    await reaSent;
    const reactResponse = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    await s.box.pressSequentially("ct");
    await reactResponse;
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");

    // Now let the stale `rea` response through (it would show D, C, A).
    const reaResponse = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "rea");
    held.release();
    expect((await reaResponse).status()).toBe(200);
    await page.waitForTimeout(300);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");
    await expect(s.box).toHaveValue("react");
  });

  // ---------- Clear ----------

  test("AC34: Clear search empties the box, reloads without a search, removes status and button, focuses the box", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await searchFor(page, "react");
    await expect(s.status).toHaveText("1 result for “react”");
    const gets = recordListGets(page);

    const response = page.waitForResponse((r) => isListGet(r.request()));
    await s.clear.click();
    expect(params(await response).has("search")).toBe(false);
    await expect(s.box).toHaveValue("");
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.status).toHaveText("");
    await expect(s.clear).toHaveCount(0);
    await expect(s.box).toBeFocused();
    await tick(page);
    expect(gets).toHaveLength(1);
  });

  test("AC34: Clear search keeps the Favorites only filter", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await favUi(page).favoritesOnly.click();
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D]);
    await searchFor(page, "react");
    await expect(s.noMatch("react")).toBeVisible();

    const response = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await s.clear.click();
    expect(params(await response).get("favorite")).toBe("true");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D]);
    await expect(favUi(page).favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(s.box).toBeFocused();
  });

  test("AC35: Escape clears like Clear search and keeps focus; Escape on an empty box sends nothing", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await s.box.click();
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    const gets = recordListGets(page);

    const response = page.waitForResponse((r) => isListGet(r.request()));
    await s.box.press("Escape");
    expect(params(await response).has("search")).toBe(false);
    await expect(s.box).toHaveValue("");
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.status).toHaveText("");
    await expect(s.clear).toHaveCount(0);
    await expect(s.box).toBeFocused();
    await tick(page);
    expect(gets).toHaveLength(1);

    // Escape on the empty box: no request.
    await s.box.press("Escape");
    await tick(page);
    expect(gets).toHaveLength(1);
    await expect(s.box).toBeFocused();
  });

  test("AC42: after a reload the box is empty, no Clear search, and the full list shows", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);

    const reloaded = page.waitForResponse((r) => isListGet(r.request()));
    await page.reload();
    expect(params(await reloaded).has("search")).toBe(false);
    await expect(sui(page).box).toHaveValue("");
    await expect(sui(page).clear).toHaveCount(0);
    await expect(sui(page).status).toHaveText("");
    await expect(ui(page).titles).toHaveText(ALL);
  });

  // ---------- Input limits and encoding ----------

  test("AC40: typing or pasting 250 characters leaves at most 200 in the box and no 400 alert", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const statuses: number[] = [];
    page.on("response", (r) => {
      if (isListGet(r.request())) statuses.push(r.status());
    });

    // Typed.
    await s.box.click();
    await s.box.pressSequentially("x".repeat(250));
    const typed = await s.box.inputValue();
    expect(typed.length).toBeLessThanOrEqual(200);
    expect(typed).toBe("x".repeat(200));
    await expect(s.status).toHaveText("No results for “" + "x".repeat(200) + "”");

    // Pasted (inserted as one edit).
    await s.box.press("Escape");
    await expect(s.box).toHaveValue("");
    await expect(ui(page).titles).toHaveText(ALL);
    await page.keyboard.insertText("y".repeat(250));
    const pasted = await s.box.inputValue();
    expect(pasted.length).toBeLessThanOrEqual(200);
    await expect(s.status).toHaveText("No results for “" + "y".repeat(pasted.length) + "”");

    expect(statuses.every((st) => st === 200)).toBe(true);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("AC41: `100%` is sent percent-encoded and shows only C; `c++` finds C++ tips", async ({ page }) => {
    await createSearchFixture(page.request);
    await seedBookmark(page.request, { url: "https://cpp.example/tips", title: "C++ tips" });
    await open(page, ["C++ tips", ...ALL]);
    const gets = recordListGets(page);

    await searchFor(page, "100%");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.C]);
    expect(gets.at(-1)!.url()).toContain("search=100%25");

    await searchFor(page, "c++");
    await expect(ui(page).titles).toHaveText(["C++ tips"]);
    expect(gets.at(-1)!.url()).toContain("search=c%2B%2B");
    await expect(sui(page).status).toHaveText("1 result for “c++”");
  });

  // ---------- Accessibility ----------

  test("AC43: Tab order is Favorites only, search box, Clear search, Clear filter, then the first control in the list", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const s = sui(page);
    const favoritesOnly = favUi(page).favoritesOnly;
    const firstLink = (title: string) => f.savedList.getByRole("link", { name: title, exact: true });

    // Empty box: Favorites only -> search box -> the first control in the list (D's title link).
    await favoritesOnly.focus();
    await page.keyboard.press("Tab");
    await expect(s.box).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(firstLink(FIXTURE_TITLES.D)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(s.box).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(favoritesOnly).toBeFocused();

    // With a search: Clear search comes right after the box.
    await page.keyboard.press("Tab");
    await searchFor(page, "read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await favoritesOnly.focus();
    await page.keyboard.press("Tab");
    await expect(s.box).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(s.clear).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(firstLink(FIXTURE_TITLES.D)).toBeFocused();

    // With a tag filter too: ... Clear search -> Clear filter -> first control in the list.
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await favoritesOnly.focus();
    await page.keyboard.press("Tab");
    await expect(s.box).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(s.clear).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(f.clearFilter).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(firstLink(FIXTURE_TITLES.C)).toBeFocused();
  });

  test("AC44: two named status regions (Tag filter, Search results), always mounted, the search one announces results", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    const tagStatus = page.getByRole("status", { name: "Tag filter", exact: true });

    await expect(s.status).toHaveCount(1);
    await expect(tagStatus).toHaveCount(1);
    await expect(ui(page).filterStatus).toHaveCount(1);
    // Mounted while empty.
    await expect(s.status).toHaveText("");
    await expect(s.status).toBeAttached();
    // role="status" is a polite live region; no aria-live override that would make it assertive or off.
    await expect(s.status).not.toHaveAttribute("aria-live", /assertive|off/);

    await searchFor(page, "read");
    await expect(s.status).toHaveText("2 results for “read”");
    await expect(s.status.getByRole("button")).toHaveCount(0);
    await expect(tagStatus).toHaveText("");

    await searchFor(page, "zzz");
    await expect(s.status).toHaveText("No results for “zzz”");

    // A tag filter goes to its own region, not the search one.
    await searchFor(page, "read");
    await ui(page).tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(tagStatus).toHaveText("Tag: work");
    await expect(s.status).toHaveText("1 result for “read”");
    await expect(s.status).toHaveCount(1);
    await expect(tagStatus).toHaveCount(1);
  });

  test("AC45: focus stays in the search box when results load, fail, or come back empty", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    let fail = false;
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isSearchGet(route.request()) || !fail) return route.fallback();
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      },
    );
    await s.box.click();

    // Results (debounced, typed).
    let response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    await s.box.pressSequentially("react");
    await response;
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.box).toBeFocused();

    // Empty.
    response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "reactzzz");
    await s.box.pressSequentially("zzz");
    await response;
    await expect(s.noMatch("reactzzz")).toBeVisible();
    await expect(s.box).toBeFocused();

    // Failure.
    fail = true;
    response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "reactzz");
    await s.box.press("Backspace");
    await response;
    await expect(favUi(page).loadAlert).toBeVisible();
    await expect(s.box).toBeFocused();
    await expect(page.getByRole("heading", { name: "Saved" })).not.toBeFocused();
  });

  test("AC46: Clear search is a button named Clear search", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await expect(s.clear).toHaveCount(0);
    await s.box.fill("react");
    await expect(s.clear).toBeVisible();
    await expect(s.clear).toHaveAccessibleName("Clear search");
    expect(await s.clear.evaluate((el) => el.tagName)).toBe("BUTTON");
    await expect(s.clear).toHaveAttribute("type", "button");
    // Inside the search landmark, outside the status region.
    await expect(s.landmark.getByRole("button", { name: "Clear search", exact: true })).toHaveCount(1);
  });

  // ---------- Combined with the tag filter and Favorites only ----------

  test("AC47: clicking C's work tag during search `read` sends tag + search, shows only C, keeps the box", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    await searchFor(page, "read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);

    const response = await withListResponse(page, (p) => p.get("tag") === "work", () => f.tagOn(FIXTURE_TITLES.C, "work").click());
    expect(params(response).get("search")).toBe("read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await expect(sui(page).box).toHaveValue("read");
    await expect(f.filterStatus).toHaveText("Tag: work");
  });

  test("AC48: Clear filter during search `read` + tag work sends search only and shows D, C", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    await searchFor(page, "read");
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);

    const response = await withListResponse(page, (p) => !p.has("tag"), () => f.clearFilter.click());
    expect(params(response).get("search")).toBe("read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(sui(page).box).toHaveValue("read");
    await expect(f.filterStatus).toHaveText("");
  });

  test("AC49: Favorites only during search `read` sends both and shows only D; toggling off shows D, C", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const fav = favUi(page);
    await searchFor(page, "read");

    let response = await withListResponse(page, (p) => p.get("favorite") === "true", () => fav.favoritesOnly.click());
    expect(params(response).get("search")).toBe("read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D]);
    await expect(sui(page).box).toHaveValue("read");

    response = await withListResponse(page, (p) => !p.has("favorite"), () => fav.favoritesOnly.click());
    expect(params(response).get("search")).toBe("read");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(sui(page).box).toHaveValue("read");
  });

  test("AC50: with tag work active, searching `rust` sends tag + search and shows only C", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);

    const response = await searchFor(page, "rust");
    expect(params(response).get("tag")).toBe("work");
    expect(params(response).get("search")).toBe("rust");
    expect(response.url()).toContain("tag=work");
    expect(response.url()).toContain("search=rust");
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await expect(f.filterStatus).toHaveText("Tag: work");
  });

  test("AC51: Clear search during search `read` + tag work keeps the tag and shows all bookmarks tagged work", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    // Another `work` bookmark that does not match `read`, so the cleared list differs from the searched one.
    await seedBookmark(page.request, { url: "https://jobs.example/board", title: "Job board", tags: ["Work"] });
    await open(page, ["Job board", ...ALL]);
    const f = ui(page);
    await searchFor(page, "read");
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);

    const response = await withListResponse(page, (p) => !p.has("search"), () => sui(page).clear.click());
    expect(params(response).get("tag")).toBe("work");
    await expect(f.titles).toHaveText(["Job board", FIXTURE_TITLES.C]);
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(sui(page).box).toHaveValue("");
  });

  // ---------- Changing bookmarks while searching ----------

  test("AC52: starring C during search `read` keeps it in place, pressed, and the search stays", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const fav = favUi(page);
    await searchFor(page, "read");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);

    const response = page.waitForResponse((r) => r.request().method() === "PATCH");
    await fav.star(FIXTURE_TITLES.C).click();
    expect((await response).status()).toBe(200);
    await expect(fav.star(FIXTURE_TITLES.C)).toHaveAttribute("aria-pressed", "true");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(sui(page).box).toHaveValue("read");
    await expect(sui(page).status).toHaveText("2 results for “read”");
  });

  test("AC53: deleting the only match keeps the search and shows the search empty state", async ({ page }) => {
    // Only C matches `read` (no D).
    await seedBookmark(page.request, { url: "https://react.dev/learn", title: FIXTURE_TITLES.A, tags: ["frontend"] });
    await seedBookmark(page.request, { url: "https://cooking.example.com/pasta", title: FIXTURE_TITLES.B, tags: ["Recipes", "home"] });
    await seedBookmark(page.request, { url: "https://example.org/rust_book", title: FIXTURE_TITLES.C, tags: ["work", "reading"] });
    await open(page, [FIXTURE_TITLES.C, FIXTURE_TITLES.B, FIXTURE_TITLES.A]);
    await searchFor(page, "read");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.C]);

    let dialogMessage = "";
    page.once("dialog", (dialog) => {
      dialogMessage = dialog.message();
      void dialog.accept();
    });
    const deleted = page.waitForResponse((r) => r.request().method() === "DELETE");
    await page.getByRole("button", { name: `Delete ${FIXTURE_TITLES.C}`, exact: true }).click();
    expect((await deleted).status()).toBe(204);
    expect(dialogMessage).toBe(`Delete "${FIXTURE_TITLES.C}"?`);

    await expect(sui(page).noMatch("read")).toBeVisible();
    await expect(sui(page).box).toHaveValue("read");
    await expect(favUi(page).noBookmarks).toHaveCount(0);
  });

  test("AC54: creating Reading tips during search `read` keeps the search and puts it at the top", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    await searchFor(page, "read");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);

    const created = page.waitForResponse((r) => r.request().method() === "POST");
    await addViaForm(page, { url: "https://example.com/tips", title: "Reading tips" });
    expect((await created).status()).toBe(201);
    await expect(ui(page).titles).toHaveText(["Reading tips", FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(sui(page).box).toHaveValue("read");
    await expect(sui(page).clear).toBeVisible();
    await expect(sui(page).status).toHaveText("3 results for “read”");
  });

  test("AC55: creating Tax forms during search `read` clears the search and shows the full list", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    await searchFor(page, "read");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);

    const reloaded = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await addViaForm(page, { url: "https://example.com/tax", title: "Tax forms" });
    await reloaded;
    await expect(ui(page).titles).toHaveText(["Tax forms", ...ALL]);
    await expect(sui(page).box).toHaveValue("");
    await expect(sui(page).clear).toHaveCount(0);
    await expect(sui(page).status).toHaveText("");
  });

  test("AC56: creating Reading tips (tag work) with search, tag and Favorites only on turns off favorites only", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const fav = favUi(page);
    await searchFor(page, "read");
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await fav.favoritesOnly.click();
    await expect(sui(page).noMatch("read")).toBeVisible();

    const reloaded = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("favorite"));
    await addViaForm(page, { url: "https://example.com/tips", title: "Reading tips", tags: "work" });
    const p = params(await reloaded);
    expect(p.get("tag")).toBe("work");
    expect(p.get("search")).toBe("read");
    await expect(f.titles).toHaveText(["Reading tips", FIXTURE_TITLES.C]);
    await expect(fav.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(sui(page).box).toHaveValue("read");
  });

  test("AC57: creating Tax forms (tag home) with search `read` and tag work clears both and shows the full list", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    await searchFor(page, "read");
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);

    const reloaded = page.waitForResponse(
      (r) => isListGet(r.request()) && !params(r).has("search") && !params(r).has("tag"),
    );
    await addViaForm(page, { url: "https://example.com/tax", title: "Tax forms", tags: "home" });
    expect(params(await reloaded).toString()).toBe("");
    await expect(f.titles).toHaveText(["Tax forms", ...ALL]);
    await expect(f.filterStatus).toHaveText("");
    await expect(f.clearFilter).toHaveCount(0);
    await expect(sui(page).box).toHaveValue("");
    await expect(sui(page).clear).toHaveCount(0);
  });

  // D25 tests use Playwright's fake clock: once paused, the app's 300 ms debounce timer cannot fire unless the
  // test advances the clock, so the create or tag click is guaranteed to happen while the pause is pending,
  // however long the POST takes. fetch is not affected by the clock.

  /** Loads the page with the fake clock installed, then pauses page time. */
  async function openWithPausedClock(page: Page) {
    await page.clock.install();
    await open(page, ALL);
    await page.clock.pauseAt(Date.now() + 60_000);
  }

  test("AC54: D25 creating a matching bookmark before the pause ends uses the typed query, with no late debounce request", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page);
    const f = ui(page);
    await f.url.fill("https://example.com/notes");
    await f.title.fill("Rust notes");
    const gets = recordListGets(page);

    await sui(page).box.fill("rust");
    const created = page.waitForResponse((r) => r.request().method() === "POST");
    await f.save.click();
    expect((await created).status()).toBe(201);
    await expect(f.titles).toHaveText(["Rust notes", FIXTURE_TITLES.C]);
    await expect(sui(page).box).toHaveValue("rust");
    await expect(sui(page).status).toHaveText("2 results for “rust”");
    // The only request so far came from the create (the clock is paused, so the debounce has not fired).
    expect(gets.map(searchOf)).toEqual(["rust"]);

    // Let the cancelled pause end: no late request.
    await page.clock.runFor(1000);
    await page.waitForTimeout(200);
    expect(gets.map(searchOf)).toEqual(["rust"]);
    await expect(f.titles).toHaveText(["Rust notes", FIXTURE_TITLES.C]);
  });

  test("AC55: D25 creating a non-matching bookmark before the pause ends clears the typed query, with no late request", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page);
    const f = ui(page);
    await f.url.fill("https://example.com/tax");
    await f.title.fill("Tax forms");
    const gets = recordListGets(page);

    await sui(page).box.fill("zzz");
    const created = page.waitForResponse((r) => r.request().method() === "POST");
    await f.save.click();
    expect((await created).status()).toBe(201);
    await expect(f.titles).toHaveText(["Tax forms", ...ALL]);
    await expect(sui(page).box).toHaveValue("");
    await expect(sui(page).clear).toHaveCount(0);
    await expect(sui(page).status).toHaveText("");
    // No search was ever applied, so the new bookmark is prepended to the loaded list: no list request.
    expect(gets).toHaveLength(0);

    await page.clock.runFor(1000);
    await page.waitForTimeout(200);
    expect(gets).toHaveLength(0);
    await expect(f.titles).toHaveText(["Tax forms", ...ALL]);
  });

  test("AC47: D25 clicking a tag before the pause ends sends tag + the typed query once, with no late request", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page);
    const f = ui(page);
    const gets = recordListGets(page);

    await sui(page).box.fill("read");
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    expect(gets).toHaveLength(1);
    expect(params(gets[0]).get("tag")).toBe("work");
    expect(searchOf(gets[0])).toBe("read");
    await expect(sui(page).status).toHaveText("1 result for “read”");

    await page.clock.runFor(1000);
    await page.waitForTimeout(200);
    expect(gets).toHaveLength(1);
  });

  // ---------- Backward compatibility ----------

  test("AC58: with no search, list requests carry no search parameter and the Tag filter locator finds one region", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    const initial = recordListGets(page);
    await open(page, ALL);
    // The first load is exactly `/bookmarks` (React StrictMode in dev may send it twice).
    expect(initial.length).toBeGreaterThanOrEqual(1);
    expect(initial.length).toBeLessThanOrEqual(2);
    for (const r of initial) expect(new URL(r.url()).search).toBe("");
    const gets = recordListGets(page);
    const f = ui(page);
    // helpers.ts filterStatus queries the "Tag filter" region by name (D23) and finds exactly one element.
    await expect(f.filterStatus).toHaveCount(1);

    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await favUi(page).favoritesOnly.click();
    await expect(page.getByText("No favorite bookmarks tagged “work”.", { exact: true })).toBeVisible();
    await favUi(page).favoritesOnly.click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);
    await f.clearFilter.click();
    await expect(f.titles).toHaveText(ALL);

    const paths = gets.map((r) => new URL(r.url()).pathname + new URL(r.url()).search);
    expect(paths).toEqual([
      "/bookmarks?tag=work",
      "/bookmarks?tag=work&favorite=true",
      "/bookmarks?tag=work",
      "/bookmarks",
    ]);
  });
});

