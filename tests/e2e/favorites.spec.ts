// UI end-to-end tests for specs/favorites.md (task 012), against the real server and SQLite.
// State: every test starts from an empty list (beforeEach deletes all bookmarks through the API);
// fixtures are seeded through the API (POST, then PATCH for favorites) before the page loads.
// Tests run serially (workers: 1). API ACs (AC1 to AC15, and AC2) are in favorites-api.spec.ts.
import { expect, test, type Page, type Request, type Route } from "@playwright/test";
import type { Bookmark } from "../../contracts/types";
import { API_URL, addViaForm, deleteAllBookmarks, favUi, isListGet, isPatch, seedBookmark, ui } from "./helpers";

/** Collects the PATCH requests the page sends. */
function recordPatches(page: Page) {
  const patches: Request[] = [];
  page.on("request", (r) => {
    if (isPatch(r)) patches.push(r);
  });
  return patches;
}

/** A gate for page.route: requests wait until `release()` is called. */
function gate() {
  let release!: () => void;
  const opened = new Promise<void>((r) => (release = r));
  return { opened, release };
}

const query = (r: Request) => Object.fromEntries(new URL(r.url()).searchParams);

async function apiFavorites(page: Page, q = "?favorite=true") {
  const res = await page.request.get(`${API_URL}/bookmarks${q}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as Bookmark[]).map((b) => b.title);
}

/** A (favorite, oldest), B (not a favorite), C (favorite, newest). */
async function seedAbc(page: Page) {
  await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
  await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
  await seedBookmark(page.request, { url: "https://c.example/", title: "C", favorite: true });
}

/** The AC12 fixture: A (fav, work, oldest), B (work), C (fav, home), D (fav, Work, newest). */
async function seedAc12(page: Page) {
  await seedBookmark(page.request, { url: "https://a.example/", title: "A", tags: ["work"], favorite: true });
  await seedBookmark(page.request, { url: "https://b.example/", title: "B", tags: ["work"] });
  await seedBookmark(page.request, { url: "https://c.example/", title: "C", tags: ["home"], favorite: true });
  await seedBookmark(page.request, { url: "https://d.example/", title: "D", tags: ["Work"], favorite: true });
}

async function open(page: Page, titles: string[]) {
  await page.goto("/");
  await expect(ui(page).titles).toHaveText(titles);
}

test.describe("favorites UI", () => {
  test.beforeEach(async ({ request }) => {
    await deleteAllBookmarks(request);
  });

  // ---------- Star button ----------

  test("AC16: each bookmark has a star with name, aria-pressed, tooltip and filled/outline icon", async ({ page }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
    await open(page, ["B", "A"]);
    const s = favUi(page);

    await expect(s.anyStar).toHaveCount(2);
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
    await expect(s.star("A")).toHaveAttribute("title", "Remove from favorites");
    await expect(s.star("B")).toHaveAttribute("aria-pressed", "false");
    await expect(s.star("B")).toHaveAttribute("title", "Add to favorites");
    // Filled vs outline star: the icon's fill.
    await expect(s.star("A").locator("svg")).toHaveAttribute("fill", "currentColor");
    await expect(s.star("B").locator("svg")).toHaveAttribute("fill", "none");
    // D2: the star sits just before the delete button in the row.
    const rowButtons = ui(page).savedList.getByRole("listitem").filter({ has: s.star("A") }).getByRole("button");
    await expect(rowButtons).toHaveText(["", ""]);
    await expect(rowButtons.nth(0)).toHaveAccessibleName("Favorite A");
    await expect(rowButtons.nth(1)).toHaveAccessibleName("Delete A");
  });

  test("AC17: clicking a non-favorite's star sends one mark request; it stays in place and the count is unchanged", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://x.example/", title: "X" });
    const a = await seedBookmark(page.request, { url: "https://a.example/", title: "A" });
    await seedBookmark(page.request, { url: "https://z.example/", title: "Z" });
    await open(page, ["Z", "A", "X"]);
    const f = ui(page);
    const s = favUi(page);
    await expect(f.count).toHaveText("3");
    const patches = recordPatches(page);

    const response = page.waitForResponse((r) => isPatch(r.request()));
    await s.star("A").click();
    expect((await response).status()).toBe(200);

    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
    await expect(s.star("A")).toHaveAttribute("title", "Remove from favorites");
    await expect(f.titles).toHaveText(["Z", "A", "X"]);
    await expect(f.count).toHaveText("3");
    expect(patches).toHaveLength(1);
    expect(new URL(patches[0].url()).pathname).toBe(`/bookmarks/${a.id}`);
    expect(patches[0].postDataJSON()).toEqual({ favorite: true });
    expect(await apiFavorites(page)).toEqual(["A"]);
  });

  test("AC18: clicking a favorite's star sends one unmark request and it stays in place", async ({ page }) => {
    await seedBookmark(page.request, { url: "https://x.example/", title: "X" });
    const a = await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    await seedBookmark(page.request, { url: "https://z.example/", title: "Z" });
    await open(page, ["Z", "A", "X"]);
    const s = favUi(page);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    const patches = recordPatches(page);

    const response = page.waitForResponse((r) => isPatch(r.request()));
    await s.star("A").click();
    expect((await response).status()).toBe(200);

    await expect(s.star("A")).toHaveAttribute("aria-pressed", "false");
    await expect(ui(page).titles).toHaveText(["Z", "A", "X"]);
    await expect(ui(page).count).toHaveText("3");
    expect(patches).toHaveLength(1);
    expect(new URL(patches[0].url()).pathname).toBe(`/bookmarks/${a.id}`);
    expect(patches[0].postDataJSON()).toEqual({ favorite: false });
    expect(await apiFavorites(page)).toEqual([]);
  });

  test("AC19: while the request is in flight the clicked star is disabled and unchanged; others stay enabled", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A" });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B", favorite: true });
    await open(page, ["B", "A"]);
    const s = favUi(page);
    const patches = recordPatches(page);
    const held = gate();
    await page.route(
      (url) => url.pathname.startsWith("/bookmarks/"),
      async (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        await held.opened;
        await route.continue();
      },
    );

    await s.star("A").click();
    await expect(s.star("A")).toBeDisabled();
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "false");
    await expect(s.star("B")).toBeEnabled();
    await expect(s.star("B")).toHaveAttribute("aria-pressed", "true");
    // A second click on the disabled star sends nothing (D7).
    await s.star("A").click({ force: true });
    expect(patches).toHaveLength(1);

    const response = page.waitForResponse((r) => isPatch(r.request()));
    held.release();
    expect((await response).status()).toBe(200);
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
    await expect(s.star("A")).toBeEnabled();
    // Polled, so a late duplicate request would also be caught.
    await expect.poll(() => patches.length).toBe(1);
  });

  const SERVER_ERROR_ALERT = "Could not update favorite: Request failed (500)";

  test("AC20: a 500 or a network error shows the alert, keeps the previous state and re-enables the star", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A" });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B", favorite: true });
    await open(page, ["B", "A"]);
    const s = favUi(page);
    let mode: "500" | "abort" = "500";
    await page.route(
      (url) => url.pathname.startsWith("/bookmarks/"),
      async (route: Route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        if (mode === "500") {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Internal error", fields: {} } }),
          });
        } else {
          await route.abort("failed");
        }
      },
    );

    // Mark fails with a 500.
    await s.star("A").click();
    await expect(s.favoriteAlert).toBeVisible();
    await expect(s.favoriteAlert).toHaveText(SERVER_ERROR_ALERT);
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "false");
    await expect(s.star("A")).toBeEnabled();
    await expect(ui(page).titles).toHaveText(["B", "A"]);

    // Unmark fails with a network error.
    // The 500 alert is still shown, so wait for the aborted request and for the alert text to change;
    // otherwise the assertions below could pass on the stale alert.
    mode = "abort";
    const failed = page.waitForEvent("requestfailed", (r) => isPatch(r));
    await s.star("B").click();
    await failed;
    await expect(s.favoriteAlert).toHaveCount(1);
    await expect(s.favoriteAlert).not.toHaveText(SERVER_ERROR_ALERT);
    await expect(s.favoriteAlert).toHaveText(/^Could not update favorite: .+/);
    await expect(s.star("B")).toHaveAttribute("aria-pressed", "true");
    await expect(s.star("B")).toBeEnabled();
    await expect(ui(page).titles).toHaveText(["B", "A"]);

    // Nothing changed on the server.
    expect(await apiFavorites(page)).toEqual(["B"]);
  });

  test("AC21: a 404 from the star removes the bookmark with no favorite alert", async ({ page }) => {
    const a = await seedBookmark(page.request, { url: "https://a.example/", title: "A" });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
    await open(page, ["B", "A"]);
    const f = ui(page);
    const s = favUi(page);
    await expect(f.count).toHaveText("2");

    // Deleted elsewhere (e.g. another tab).
    expect((await page.request.delete(`${API_URL}/bookmarks/${a.id}`)).status()).toBe(204);

    const response = page.waitForResponse((r) => isPatch(r.request()));
    await s.star("A").click();
    expect((await response).status()).toBe(404);

    await expect(f.titles).toHaveText(["B"]);
    await expect(f.count).toHaveText("1");
    await expect(s.star("A")).toHaveCount(0);
    await expect(s.favoriteAlert).toHaveCount(0);
    await expect(page.getByText(/Could not update favorite/)).toHaveCount(0);
  });

  test("AC22: a marked favorite is still pressed after reload", async ({ page }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A" });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
    await open(page, ["B", "A"]);
    const s = favUi(page);

    await s.star("A").click();
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await expect(ui(page).titles).toHaveText(["B", "A"]);
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
    await expect(s.star("B")).toHaveAttribute("aria-pressed", "false");
  });

  test("AC23: while the first list request is pending, loading text shows, no stars, Favorites only unpressed", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    const s = favUi(page);
    const held = gate();
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isListGet(route.request())) return route.fallback();
        await held.opened;
        await route.continue();
      },
    );

    await page.goto("/");
    await expect(s.loading).toBeVisible();
    await expect(s.anyStar).toHaveCount(0);
    await expect(s.favoritesOnly).toBeVisible();
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");

    held.release();
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
    await expect(s.loading).toHaveCount(0);
  });

  test("AC24: when the first list request fails, the load alert shows, no stars, Favorites only unpressed", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    const s = favUi(page);
    await page.route(
      (url) => url.pathname === "/bookmarks",
      async (route) => {
        if (!isListGet(route.request())) return route.fallback();
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      },
    );

    await page.goto("/");
    await expect(s.loadAlert).toBeVisible();
    await expect(s.loadAlert).toHaveText(/^Could not load bookmarks: .+/);
    await expect(s.anyStar).toHaveCount(0);
    await expect(s.loading).toHaveCount(0);
    await expect(s.favoritesOnly).toBeVisible();
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
  });

  test("AC25: with no bookmarks, the empty state shows and Favorites only is shown unpressed", async ({ page }) => {
    await page.goto("/");
    const s = favUi(page);
    await expect(s.noBookmarks).toBeVisible();
    await expect(s.favoritesOnly).toBeVisible();
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(s.anyStar).toHaveCount(0);
    await expect(s.favoritesEmpty).toHaveCount(0);
  });

  // ---------- "Favorites only" view ----------

  test("AC26: Favorites only requests favorites, shows C and A in order, and the count shows 2", async ({ page }) => {
    await seedAbc(page);
    await open(page, ["C", "B", "A"]);
    const s = favUi(page);

    const req = page.waitForRequest(isListGet);
    await s.favoritesOnly.click();
    expect(query(await req)).toEqual({ favorite: "true" });

    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(ui(page).titles).toHaveText(["C", "A"]);
    await expect(ui(page).count).toHaveText("2");
    await expect(s.star("C")).toHaveAttribute("aria-pressed", "true");
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
  });

  test("AC27: clicking Favorites only again requests and shows the full list", async ({ page }) => {
    await seedAbc(page);
    await open(page, ["C", "B", "A"]);
    const s = favUi(page);
    await s.favoritesOnly.click();
    await expect(ui(page).titles).toHaveText(["C", "A"]);

    const req = page.waitForRequest(isListGet);
    await s.favoritesOnly.click();
    expect(new URL((await req).url()).search).toBe("");

    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(ui(page).titles).toHaveText(["C", "B", "A"]);
    await expect(ui(page).count).toHaveText("3");
  });

  test("AC28: while the favorites request is pending, loading text replaces the list and the toggle is pressed", async ({
    page,
  }) => {
    await seedAbc(page);
    await open(page, ["C", "B", "A"]);
    const s = favUi(page);
    const held = gate();
    await page.route(
      (url) => url.pathname === "/bookmarks" && url.searchParams.get("favorite") === "true",
      async (route) => {
        await held.opened;
        await route.continue();
      },
    );

    await s.favoritesOnly.click();
    await expect(s.loading).toBeVisible();
    await expect(ui(page).savedList).toHaveCount(0);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");

    held.release();
    await expect(ui(page).titles).toHaveText(["C", "A"]);
    await expect(s.loading).toHaveCount(0);
  });

  test("AC29: a failed favorites request shows the load alert, keeps the toggle pressed; clicking again shows all", async ({
    page,
  }) => {
    await seedAbc(page);
    await open(page, ["C", "B", "A"]);
    const s = favUi(page);
    await page.route(
      (url) => url.pathname === "/bookmarks" && url.searchParams.get("favorite") === "true",
      (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }),
    );

    await s.favoritesOnly.click();
    await expect(s.loadAlert).toBeVisible();
    await expect(s.loadAlert).toHaveText(/^Could not load bookmarks: .+/);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(s.anyStar).toHaveCount(0);

    const req = page.waitForRequest(isListGet);
    await s.favoritesOnly.click();
    expect(new URL((await req).url()).search).toBe("");
    await expect(ui(page).titles).toHaveText(["C", "B", "A"]);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(s.loadAlert).toHaveCount(0);
  });

  test("AC30: Favorites only with no favorites shows the favorites empty state and hint", async ({ page }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A" });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
    await open(page, ["B", "A"]);
    const s = favUi(page);

    await s.favoritesOnly.click();
    await expect(s.favoritesEmpty).toBeVisible();
    await expect(s.favoritesHint).toBeVisible();
    await expect(s.noBookmarks).toHaveCount(0);
    await expect(ui(page).savedList).toHaveCount(0);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
  });

  test("AC31: unmarking in the favorites view removes the bookmark; the last one leaves the empty state, view on", async ({
    page,
  }) => {
    await seedAbc(page);
    await open(page, ["C", "B", "A"]);
    const s = favUi(page);
    await s.favoritesOnly.click();
    await expect(ui(page).titles).toHaveText(["C", "A"]);

    await s.star("C").click();
    await expect(ui(page).titles).toHaveText(["A"]);
    await expect(ui(page).count).toHaveText("1");
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");

    await s.star("A").click();
    await expect(s.favoritesEmpty).toBeVisible();
    await expect(s.favoritesHint).toBeVisible();
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(ui(page).savedList).toHaveCount(0);
    expect(await apiFavorites(page)).toEqual([]);
  });

  test("AC32: deleting the only favorite in the favorites view shows the empty state and keeps the view on", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
    await open(page, ["B", "A"]);
    const s = favUi(page);
    await s.favoritesOnly.click();
    await expect(ui(page).titles).toHaveText(["A"]);

    let dialogMessage = "";
    page.once("dialog", (dialog) => {
      dialogMessage = dialog.message();
      void dialog.accept();
    });
    await page.getByRole("button", { name: "Delete A", exact: true }).click();

    await expect(s.favoritesEmpty).toBeVisible();
    expect(dialogMessage).toBe('Delete "A"?');
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(s.noBookmarks).toHaveCount(0);
    expect(await apiFavorites(page, "")).toEqual(["B"]);
  });

  test("AC33: reloading with Favorites only on shows the full list with the toggle unpressed", async ({ page }) => {
    await seedAbc(page);
    await open(page, ["C", "B", "A"]);
    const s = favUi(page);
    await s.favoritesOnly.click();
    await expect(ui(page).titles).toHaveText(["C", "A"]);

    await page.reload();
    await expect(ui(page).titles).toHaveText(["C", "B", "A"]);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(ui(page).count).toHaveText("3");
  });

  // ---------- Favorites with the tag filter ----------

  test("AC34: Favorites only with tag work active requests both and shows favorites tagged work", async ({ page }) => {
    await seedAc12(page);
    await open(page, ["D", "C", "B", "A"]);
    const f = ui(page);
    const s = favUi(page);
    await f.tagOn("A", "work").click();
    await expect(f.titles).toHaveText(["D", "B", "A"]);

    const req = page.waitForRequest(isListGet);
    await s.favoritesOnly.click();
    expect(query(await req)).toEqual({ tag: "work", favorite: "true" });

    await expect(f.titles).toHaveText(["D", "A"]);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(f.clearFilter).toBeVisible();
    await expect(f.count).toHaveText("2");
  });

  test("AC35: clicking a tag with Favorites only on keeps the view and shows favorites with that tag", async ({ page }) => {
    await seedAc12(page);
    await open(page, ["D", "C", "B", "A"]);
    const f = ui(page);
    const s = favUi(page);
    await s.favoritesOnly.click();
    await expect(f.titles).toHaveText(["D", "C", "A"]);

    const req = page.waitForRequest(isListGet);
    await f.tagOn("A", "work").click();
    expect(query(await req)).toEqual({ tag: "work", favorite: "true" });

    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(f.titles).toHaveText(["D", "A"]);
  });

  test("AC36: with both filters on and no matching favorite, the combined empty state shows", async ({ page }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", tags: ["home"], favorite: true });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B", tags: ["work"] });
    await open(page, ["B", "A"]);
    const f = ui(page);
    const s = favUi(page);
    await f.tagOn("B", "work").click();
    await expect(f.titles).toHaveText(["B"]);

    await s.favoritesOnly.click();
    await expect(page.getByText("No favorite bookmarks tagged “work”.", { exact: true })).toBeVisible();
    await expect(f.clearFilter).toBeVisible();
    await expect(page.getByText("No bookmarks tagged “work”.", { exact: true })).toHaveCount(0);
    await expect(s.favoritesEmpty).toHaveCount(0);
    await expect(s.noBookmarks).toHaveCount(0);
    await expect(f.savedList).toHaveCount(0);
  });

  test("AC37: Clear filter with both filters on removes only the tag; all favorites show", async ({ page }) => {
    await seedAc12(page);
    await open(page, ["D", "C", "B", "A"]);
    const f = ui(page);
    const s = favUi(page);
    await f.tagOn("A", "work").click();
    await s.favoritesOnly.click();
    await expect(f.titles).toHaveText(["D", "A"]);

    const req = page.waitForRequest(isListGet);
    await f.clearFilter.click();
    expect(query(await req)).toEqual({ favorite: "true" });

    await expect(f.titles).toHaveText(["D", "C", "A"]);
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "true");
    await expect(f.filterStatus).toHaveText("");
    await expect(f.clearFilter).toHaveCount(0);
    await expect(f.count).toHaveText("3");
  });

  // ---------- Creating while filters are on ----------

  test("AC38: the add form has no favorite control and a saved bookmark is not a favorite", async ({ page }) => {
    await page.goto("/");
    const f = ui(page);
    const s = favUi(page);
    await expect(s.noBookmarks).toBeVisible();
    const form = page.locator("form").filter({ has: f.save });
    await expect(form).toHaveCount(1);
    await expect(form.getByRole("checkbox")).toHaveCount(0);
    await expect(form.getByRole("switch")).toHaveCount(0);
    await expect(form.getByRole("button")).toHaveText(["Save bookmark"]);
    await expect(form.getByLabel(/favorite/i)).toHaveCount(0);
    await expect(form.getByText(/favorite/i)).toHaveCount(0);

    const post = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/bookmarks");
    await addViaForm(page, { url: "https://n.example/", title: "N" });
    expect(Object.keys((await post).postDataJSON() as object)).not.toContain("favorite");
    await expect(s.star("N")).toHaveAttribute("aria-pressed", "false");
  });

  test("AC39: creating with no filter on adds the bookmark at the top as not a favorite", async ({ page }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    await open(page, ["A"]);
    const s = favUi(page);

    await addViaForm(page, { url: "https://n.example/", title: "N" });
    await expect(ui(page).titles).toHaveText(["N", "A"]);
    await expect(s.star("N")).toHaveAttribute("aria-pressed", "false");
    await expect(s.star("A")).toHaveAttribute("aria-pressed", "true");
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(ui(page).count).toHaveText("2");
  });

  test("AC40: creating with Favorites only on turns it off and shows the full list with the new one on top", async ({
    page,
  }) => {
    await seedBookmark(page.request, { url: "https://a.example/", title: "A", favorite: true });
    await seedBookmark(page.request, { url: "https://b.example/", title: "B" });
    await open(page, ["B", "A"]);
    const s = favUi(page);
    await s.favoritesOnly.click();
    await expect(ui(page).titles).toHaveText(["A"]);

    await addViaForm(page, { url: "https://n.example/", title: "N" });
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(ui(page).titles).toHaveText(["N", "B", "A"]);
    await expect(s.star("N")).toHaveAttribute("aria-pressed", "false");
    await expect(ui(page).count).toHaveText("3");
    await expect(ui(page).filterStatus).toHaveText("");
  });

  test("AC41: creating `Work, news` with both filters on turns favorites off and keeps the work filter", async ({
    page,
  }) => {
    await seedAc12(page);
    await open(page, ["D", "C", "B", "A"]);
    const f = ui(page);
    const s = favUi(page);
    await f.tagOn("A", "work").click();
    await s.favoritesOnly.click();
    await expect(f.titles).toHaveText(["D", "A"]);

    await addViaForm(page, { url: "https://e.example/", title: "E", tags: "Work, news" });
    await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(f.clearFilter).toBeVisible();
    await expect(f.titles).toHaveText(["E", "D", "B", "A"]);
    await expect(s.star("E")).toHaveAttribute("aria-pressed", "false");
    await expect(f.count).toHaveText("4");
  });

  for (const [label, tags] of [
    ["`home`", "home"],
    ["no tags", ""],
  ] as const) {
    test(`AC42: creating with ${label} with both filters on turns both off and shows the full list`, async ({ page }) => {
      await seedAc12(page);
      await open(page, ["D", "C", "B", "A"]);
      const f = ui(page);
      const s = favUi(page);
      await f.tagOn("A", "work").click();
      await s.favoritesOnly.click();
      await expect(f.titles).toHaveText(["D", "A"]);

      await addViaForm(page, { url: "https://e.example/", title: "E", tags });
      await expect(s.favoritesOnly).toHaveAttribute("aria-pressed", "false");
      await expect(f.filterStatus).toHaveText("");
      await expect(f.clearFilter).toHaveCount(0);
      await expect(f.titles).toHaveText(["E", "D", "C", "B", "A"]);
      await expect(s.star("E")).toHaveAttribute("aria-pressed", "false");
      await expect(f.count).toHaveText("5");
    });
  }
});
