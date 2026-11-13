// Extra UI end-to-end tests for the search bar (specs/search.md), covering user-facing behaviour that
// search.spec.ts does not assert end to end: a 320px viewport, keyboard-only activation of "Clear search",
// real clipboard paste, multi-byte and emoji input at the length limit, Escape/Clear races with in-flight or
// pending searches, searching again after a reload, a 400 for the search, and deleting the last match while
// a tag filter or "Favorites only" is on.
// State: every test starts from an empty list (beforeEach deletes all bookmarks through the API).
// Tests run serially (workers: 1). Locators use roles and accessible names only; status regions are looked up
// by name (D23). Timing uses Playwright's fake clock: with page time paused, the app's 300 ms debounce cannot
// fire until the test advances the clock. "No late request" checks then trigger a sentinel request (a
// "Favorites only" click) and wait for it: a request the debounce had started would be recorded before the
// sentinel, so the recorded list is complete without a fixed wait.
import { expect, test, type Page, type Request } from "@playwright/test";
import { deleteAllBookmarks, favUi, isListGet, seedBookmark, ui } from "./helpers";
import { FIXTURE_TITLES, createSearchFixture } from "./search-helpers";

const ALL = [FIXTURE_TITLES.D, FIXTURE_TITLES.C, FIXTURE_TITLES.B, FIXTURE_TITLES.A];

function sui(page: Page) {
  return {
    box: page.getByRole("searchbox", { name: "Search bookmarks", exact: true }),
    landmark: page.getByRole("search"),
    clear: page.getByRole("button", { name: "Clear search", exact: true }),
    status: page.getByRole("status", { name: "Search results", exact: true }),
    noMatch: (q: string) => page.getByText(`No bookmarks match “${q}”.`, { exact: true }),
  };
}

const params = (r: { url(): string }) => new URL(r.url()).searchParams;
const searchOf = (r: { url(): string }) => params(r).get("search");
const isSearchGet = (r: Request) => isListGet(r) && params(r).has("search");

/** Collects the GET /bookmarks requests the page sends from now on. */
function recordListGets(page: Page) {
  const gets: Request[] = [];
  page.on("request", (r) => {
    if (isListGet(r)) gets.push(r);
  });
  return gets;
}

/** Collects the status of every GET /bookmarks response from now on. */
function recordListStatuses(page: Page) {
  const statuses: number[] = [];
  page.on("response", (r) => {
    if (isListGet(r.request())) statuses.push(r.status());
  });
  return statuses;
}

/** Gates created by the current test; afterEach releases them so a failed test leaves no route hanging. */
const openGates: Array<() => void> = [];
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

/** Loads the page with the fake clock installed, then pauses page time (the debounce only fires on runFor). */
async function openWithPausedClock(page: Page, titles: string[]) {
  await page.clock.install();
  await open(page, titles);
  await page.clock.pauseAt(Date.now() + 60_000);
}

/** Types `q` into the box, presses Enter and waits for that search's response. */
async function searchFor(page: Page, q: string) {
  const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === q.trim());
  await sui(page).box.fill(q);
  await sui(page).box.press("Enter");
  return response;
}

/**
 * Puts `text` on the clipboard and pastes it into the focused element with the platform shortcut.
 * Headless Chromium has its own clipboard; in a headed run this overwrites the real system clipboard.
 */
async function pasteText(page: Page, text: string) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press("ControlOrMeta+V");
}

/**
 * Clicks "Favorites only" and waits for its list request, as a sentinel: any request the page started earlier
 * has been recorded by then (see the header comment).
 */
async function sentinel(page: Page) {
  const response = page.waitForResponse((r) => isListGet(r.request()) && params(r).get("favorite") === "true");
  await favUi(page).favoritesOnly.click();
  await response;
}

const queryOf = (r: { url(): string }) => new URL(r.url()).search;

/** True when the string has no unpaired UTF-16 surrogate (i.e. no half emoji). */
const isWellFormed = (s: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

test.describe("search bar: extra user-facing behaviour", () => {
  test.beforeEach(async ({ request }) => {
    await deleteAllBookmarks(request);
  });

  test.afterEach(async ({ page }) => {
    for (const release of openGates.splice(0)) release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  // ---------- Narrow (mobile) viewport ----------

  // The 320px layout checks go beyond the ACs (the spec sets no viewport); they guard that the search row stays
  // usable on a small phone. The Clear search part is AC34.
  test("AC24, AC34: at 320px wide the search row fits, the box and Clear search sit side by side, and Clear search works", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);

    await searchFor(page, "read");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(s.box).toBeVisible();
    await expect(s.clear).toBeVisible();
    // On a short phone screen the list card starts below the fold; once scrolled to, the whole row is on screen.
    await s.box.scrollIntoViewIfNeeded();
    await expect(s.box).toBeInViewport({ ratio: 1 });
    await expect(s.clear).toBeInViewport({ ratio: 1 });

    const row = (await s.landmark.boundingBox())!;
    const box = (await s.box.boundingBox())!;
    const clear = (await s.clear.boundingBox())!;
    // Usable width for typing, on one row, Clear search to the right of the box without overlapping it.
    expect(box.width).toBeGreaterThanOrEqual(100);
    expect(clear.x).toBeGreaterThanOrEqual(box.x + box.width);
    expect(Math.abs(clear.y + clear.height / 2 - (box.y + box.height / 2))).toBeLessThan(box.height / 2);
    expect(clear.x + clear.width).toBeLessThanOrEqual(320);
    // Both stay inside the search row (nothing spills out of the card).
    expect(box.x).toBeGreaterThanOrEqual(row.x);
    expect(clear.x + clear.width).toBeLessThanOrEqual(row.x + row.width + 0.5);

    // No sideways scrolling of the page.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // The status text is shown and Clear search still works at this width.
    await expect(s.status).toHaveText("2 results for “read”");
    const cleared = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await s.clear.click();
    await cleared;
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.box).toBeFocused();
  });

  // BUG (layout, AC31 empty state with a long query): the search empty state "No bookmarks match “<q>”." is a
  // plain <p> inside `.empty`, which has no `overflow-wrap` (unlike `.search-status` and
  // `.filter-indicator strong`, which use `overflow-wrap: anywhere`). A query with no spaces, up to the 200
  // allowed characters (e.g. a pasted long URL), cannot wrap, and its min-content width stretches the whole
  // "Saved" card: measured with 200 `x`, the card grows to ~1680px and the search input to ~1536px, at a 320px
  // viewport and at 1280px alike. The page then scrolls sideways (scrollWidth 1697 at 320px) and the search box
  // and "Clear search" end up partly off screen. Expected: the text wraps and the page never scrolls sideways.
  test.fail(
    "AC31, AC40: at 320px a 200-character query with no spaces wraps in the status and empty state, without sideways page scroll",
    async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await createSearchFixture(page.request);
      await open(page, ALL);
      const s = sui(page);
      const q = "x".repeat(200);

      await searchFor(page, q);
      await expect(s.status).toHaveText(`No results for “${q}”`);
      await expect(s.noMatch(q)).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, "page scrolls sideways by this many px").toBeLessThanOrEqual(0);
      const empty = (await s.noMatch(q).boundingBox())!;
      expect(empty.x + empty.width, "right edge of the empty-state text").toBeLessThanOrEqual(320);
      await s.box.scrollIntoViewIfNeeded();
      await expect(s.box).toBeInViewport({ ratio: 1 });
      await expect(s.clear).toBeInViewport({ ratio: 1 });
    },
  );

  // ---------- Keyboard only ----------

  test("AC34, AC43, AC46: keyboard only: Tab into the box, search with Enter, Tab to Clear search and press Enter", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);

    // From the top of the page, Tab until the search box has focus (no mouse, no programmatic focus).
    await page.keyboard.press("Tab");
    for (let i = 0; i < 10 && !(await s.box.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(s.box).toBeFocused();

    const searched = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    await page.keyboard.type("react");
    await page.keyboard.press("Enter");
    await searched;
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);

    await page.keyboard.press("Tab");
    await expect(s.clear).toBeFocused();
    const cleared = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await page.keyboard.press("Enter");
    await cleared;
    await expect(s.box).toHaveValue("");
    await expect(s.clear).toHaveCount(0);
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.status).toHaveText("");
    // Focus is not lost to <body> when the focused button unmounts.
    await expect(s.box).toBeFocused();
  });

  test("AC34, AC46: keyboard only: Space on a focused Clear search clears the search and focuses the box", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await s.box.click();
    await searchFor(page, "read");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);

    await page.keyboard.press("Tab");
    await expect(s.clear).toBeFocused();
    // Shift+Tab goes back to the box (Clear search comes right after it), then Tab returns to the button.
    await page.keyboard.press("Shift+Tab");
    await expect(s.box).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(s.clear).toBeFocused();

    const cleared = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await page.keyboard.press("Space");
    await cleared;
    await expect(s.box).toHaveValue("");
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.box).toBeFocused();
  });

  // ---------- Paste ----------

  test("AC26, AC41: pasting a two-word query over the current one sends one request after the pause and finds B", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    await s.box.click();
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    const gets = recordListGets(page);

    await s.box.press("ControlOrMeta+A");
    await pasteText(page, "pasta home");
    await expect(s.box).toHaveValue("pasta home");
    // Nothing is sent until the pause ends.
    expect(gets).toHaveLength(0);
    await page.clock.runFor(299);
    expect(gets).toHaveLength(0);

    const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "pasta home");
    await page.clock.runFor(1);
    await response;
    // The space is percent-encoded (not `+`), and the two terms match different fields (D19).
    expect(gets.map((r) => new URL(r.url()).search)).toEqual(["?search=pasta%20home"]);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.B]);
    await expect(s.status).toHaveText("1 result for “pasta home”");

    await expect(s.box).toBeFocused();
    await page.clock.runFor(1000);
    await sentinel(page);
    expect(gets.map(queryOf)).toEqual(["?search=pasta%20home", "?favorite=true&search=pasta%20home"]);
  });

  test("AC8, D1: pasted text with surrounding spaces and a line break is searched trimmed", async ({ page }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    const gets = recordListGets(page);

    await s.box.click();
    await pasteText(page, "  react\n");
    // A single-line input drops the line break; the spaces stay in the box.
    await expect(s.box).toHaveValue("  react");
    await expect(s.clear).toBeVisible();
    const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    await page.clock.runFor(300);
    await response;
    expect(gets.map(searchOf)).toEqual(["react"]);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    await expect(s.status).toHaveText("1 result for “react”");
  });

  // ---------- Multi-byte and emoji ----------

  test("AC15, AC41: an emoji or accented query entered in the box is sent encoded and finds only the exact match", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://cafe.example/menu", title: "Cafe menu" });
    await seedBookmark(page.request, { url: "https://party.example/notes", title: "Café 🎉 notes" });
    await open(page, ["Café 🎉 notes", "Cafe menu"]);
    const s = sui(page);
    const gets = recordListGets(page);

    await searchFor(page, "🎉");
    await expect(ui(page).titles).toHaveText(["Café 🎉 notes"]);
    await expect(s.status).toHaveText("1 result for “🎉”");
    expect(new URL(gets.at(-1)!.url()).search).toBe("?search=%F0%9F%8E%89");

    // Accents are not ignored (`café` does not match "Cafe menu").
    await searchFor(page, "café");
    await expect(ui(page).titles).toHaveText(["Café 🎉 notes"]);
    await expect(s.status).toHaveText("1 result for “café”");
    expect(new URL(gets.at(-1)!.url()).search).toBe("?search=caf%C3%A9");
  });

  test("AC40: 250 accented characters stop at exactly 200 in the box, and the server accepts 200 multi-byte code points", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    const statuses = recordListStatuses(page);

    await s.box.click();
    await page.keyboard.insertText("é".repeat(250));
    await expect(s.box).toHaveValue("é".repeat(200));
    const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "é".repeat(200));
    await page.clock.runFor(300);
    expect((await response).status()).toBe(200);
    await expect(s.status).toHaveText(`No results for “${"é".repeat(200)}”`);
    expect(statuses).toEqual([200]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("AC40: pasting 250 emoji stops at the input limit without a half emoji, and the search succeeds", async ({ page }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    const statuses = recordListStatuses(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await s.box.click();
    await pasteText(page, "🎉".repeat(250));
    const value = await s.box.inputValue();
    // maxlength counts UTF-16 code units, so at most 100 emoji fit (allowed by the spec, Edge cases).
    expect(value.length).toBeLessThanOrEqual(200);
    expect(value.length).toBeGreaterThan(0);
    expect(isWellFormed(value)).toBe(true);
    expect(value).toBe("🎉".repeat(value.length / 2));

    const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === value);
    await page.clock.runFor(300);
    expect((await response).status()).toBe(200);
    await expect(s.status).toHaveText(`No results for “${value}”`);
    expect(statuses).toEqual([200]);
    expect(errors).toEqual([]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("AC40: an emoji that would cross the 200 limit is not cut in half, and the search is still sent", async ({ page }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    const statuses = recordListStatuses(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await s.box.click();
    // 199 code units, then a 2-unit emoji: only one unit of room is left.
    await page.keyboard.insertText("x".repeat(199) + "🎉");
    const value = await s.box.inputValue();
    expect(value.length).toBeLessThanOrEqual(200);
    expect(isWellFormed(value)).toBe(true);

    const response = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === value.trim());
    await page.clock.runFor(300);
    expect((await response).status()).toBe(200);
    await expect(s.status).toHaveText(`No results for “${value}”`);
    expect(statuses).toEqual([200]);
    expect(errors).toEqual([]);
  });

  // ---------- Escape / Clear races ----------

  test("AC35, AC39: Escape while a search request is in flight shows the full list; the late search response is ignored", async ({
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
    await s.box.fill("react");
    await s.box.press("Enter");
    await sent;
    await expect(favUi(page).loading).toBeVisible();

    const cleared = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await s.box.press("Escape");
    await cleared;
    await expect(ui(page).titles).toHaveText(ALL);

    // The held `react` response now arrives; it must not replace the full list.
    const late = page.waitForResponse((r) => isListGet(r.request()) && searchOf(r) === "react");
    held.release();
    const lateRes = await late;
    expect(lateRes.status()).toBe(200);
    // The late body has been delivered to the page...
    await lateRes.finished();
    // ...and React has committed anything it might have caused. commit anything the late response might have caused.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.status).toHaveText("");
    await expect(s.box).toHaveValue("");
    await expect(s.clear).toHaveCount(0);
    await expect(s.box).toBeFocused();
  });

  test("AC34: Clear search clicked while an edit's pause is pending sends one unfiltered request and nothing late", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    await s.box.click();
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);
    const gets = recordListGets(page);

    // Rapid edit (pause pending, clock paused), then Clear search before it ends.
    await s.box.pressSequentially("ion");
    await expect(s.box).toHaveValue("reaction");
    expect(gets).toHaveLength(0);
    const cleared = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await s.clear.click();
    await cleared;
    await expect(ui(page).titles).toHaveText(ALL);

    await expect(s.box).toHaveValue("");
    await expect(s.status).toHaveText("");
    await page.clock.runFor(1000);
    await sentinel(page);
    expect(gets.map(queryOf)).toEqual(["", "?favorite=true"]);
  });

  test("AC35: rapid typing then Escape before the pause ends sends no request at all", async ({ page }) => {
    await createSearchFixture(page.request);
    await openWithPausedClock(page, ALL);
    const s = sui(page);
    const gets = recordListGets(page);

    await s.box.click();
    await s.box.pressSequentially("react");
    await page.clock.runFor(299);
    await s.box.press("Escape");
    await expect(s.box).toHaveValue("");
    await expect(s.clear).toHaveCount(0);

    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.status).toHaveText("");
    await expect(s.box).toBeFocused();
    await page.clock.runFor(1000);
    await sentinel(page);
    expect(gets.map(queryOf)).toEqual(["?favorite=true"]);
  });

  // ---------- After a reload ----------

  // The state right after the reload is asserted by search.spec.ts AC42; this checks only that searching works again.
  test("AC42: after a reload a new search works as before and Clear search comes back", async ({ page }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await searchFor(page, "react");
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.A]);

    const reloaded = page.waitForResponse((r) => isListGet(r.request()));
    await page.reload();
    await reloaded;

    const response = await searchFor(page, "read");
    expect(response.status()).toBe(200);
    await expect(ui(page).titles).toHaveText([FIXTURE_TITLES.D, FIXTURE_TITLES.C]);
    await expect(s.status).toHaveText("2 results for “read”");
    await expect(s.clear).toBeVisible();
    await s.clear.click();
    await expect(ui(page).titles).toHaveText(ALL);
  });

  // ---------- Server rejects the search ----------

  test("AC30: a 400 ValidationError for the search shows the load alert, keeps the box, and Clear search recovers", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const s = sui(page);
    await page.route(
      (url) => url.pathname === "/bookmarks",
      (route) =>
        isSearchGet(route.request())
          ? route.fulfill({
              status: 400,
              contentType: "application/json",
              body: JSON.stringify({
                error: { message: "Invalid query", fields: { search: "Search must be at most 200 characters" } },
              }),
            })
          : route.fallback(),
    );

    await s.box.click();
    const rejected = await searchFor(page, "react");
    expect(rejected.status()).toBe(400);
    await expect(favUi(page).loadAlert).toHaveText("Could not load bookmarks: Request failed (400)");
    await expect(s.box).toHaveValue("react");
    await expect(s.box).toBeFocused();
    await expect(s.clear).toBeVisible();
    await expect(s.status).toHaveText("");
    await expect(ui(page).titles).toHaveCount(0);
    // Only the load alert is shown, and the add form stays usable.
    await expect(page.getByRole("alert")).toHaveCount(1);
    await expect(ui(page).save).toBeEnabled();

    const cleared = page.waitForResponse((r) => isListGet(r.request()) && !params(r).has("search"));
    await s.clear.click();
    expect((await cleared).status()).toBe(200);
    await expect(favUi(page).loadAlert).toHaveCount(0);
    await expect(ui(page).titles).toHaveText(ALL);
    await expect(s.box).toBeFocused();
  });

  // ---------- Deleting the last match while a filter is on ----------

  test("AC53, D13, D14: deleting the last match with the tag filter on keeps search and tag and shows only the search empty state", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const s = sui(page);
    await searchFor(page, "read");
    await f.tagOn(FIXTURE_TITLES.C, "work").click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.C]);

    page.once("dialog", (dialog) => void dialog.accept());
    const deleted = page.waitForResponse((r) => r.request().method() === "DELETE");
    await page.getByRole("button", { name: `Delete ${FIXTURE_TITLES.C}`, exact: true }).click();
    expect((await deleted).status()).toBe(204);

    await expect(s.noMatch("read")).toBeVisible();
    await expect(s.status).toHaveText("No results for “read”");
    await expect(page.getByText("No bookmarks tagged “work”.", { exact: true })).toHaveCount(0);
    await expect(favUi(page).noBookmarks).toHaveCount(0);
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(f.clearFilter).toBeVisible();
    await expect(s.box).toHaveValue("read");
    await expect(s.clear).toBeVisible();
    // Clear search then shows what is left for the tag (nothing: C was the only `work` bookmark).
    await s.clear.click();
    await expect(page.getByText("No bookmarks tagged “work”.", { exact: true })).toBeVisible();
    await expect(s.noMatch("read")).toHaveCount(0);
  });

  test("AC53, D13, D14: deleting the last match with Favorites only on keeps the search and shows only the search empty state", async ({
    page,
  }) => {
    await createSearchFixture(page.request);
    await open(page, ALL);
    const f = ui(page);
    const s = sui(page);
    const fav = favUi(page);
    await searchFor(page, "read");
    await fav.favoritesOnly.click();
    await expect(f.titles).toHaveText([FIXTURE_TITLES.D]);

    page.once("dialog", (dialog) => void dialog.accept());
    const deleted = page.waitForResponse((r) => r.request().method() === "DELETE");
    await page.getByRole("button", { name: `Delete ${FIXTURE_TITLES.D}`, exact: true }).click();
    expect((await deleted).status()).toBe(204);

    await expect(s.noMatch("read")).toBeVisible();
    await expect(fav.favoritesEmpty).toHaveCount(0);
    await expect(fav.noBookmarks).toHaveCount(0);
    await expect(fav.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(s.box).toHaveValue("read");
    // The status text follows the shown list, so it now reports no results, and the count is gone.
    await expect(s.status).toHaveText("No results for “read”");
    await expect(f.titles).toHaveCount(0);
    await expect(f.count).not.toHaveText(/^\d+$/);
  });
});
