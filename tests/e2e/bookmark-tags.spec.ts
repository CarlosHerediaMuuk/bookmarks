// End-to-end tests for specs/bookmark-tags.md (task 006), against the real server and SQLite.
// State: every test starts from an empty list (beforeEach deletes all bookmarks through the API),
// and the run uses a fresh temp DB file (see playwright.config.ts). Tests run serially (workers: 1).
//
// AC21 (pre-tags database) runs against a second server instance (port 3002) started on a copy
// of a pre-tags fixture DB (fixtures/make-pre-tags-db.mjs). The Vite proxy is hardwired to :3001,
// so that test routes the page's /bookmarks requests to :3002 with page.route. It is also covered
// by the server test from task 001 (server/src/db.test.ts, "openDb on a pre-tags database file").
import { expect, test } from "@playwright/test";
import type { Bookmark, ValidationError } from "../../contracts/types";
import { API_URL, LEGACY_API_URL, addViaForm, createAbcFixture, createBookmark, deleteAllBookmarks, ui } from "./helpers";

test.describe("bookmark tags", () => {
  test.beforeEach(async ({ request, page }) => {
    await deleteAllBookmarks(request);
    await page.goto("/");
  });

  test("AC23: creating with `work, reading` sends and shows exactly those tags and clears the form", async ({
    page,
    request,
  }) => {
    const f = ui(page);
    // An existing bookmark, so the test shows the new one goes on top.
    await createBookmark(request, { url: "https://older.example/", title: "Older" });
    await page.reload();
    await expect(f.titles).toHaveText(["Older"]);

    const post = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/bookmarks");
    await addViaForm(page, { url: "https://example.com/", title: "Example", tags: "work, reading" });
    expect((await post).postDataJSON()).toMatchObject({ tags: ["work", "reading"] });

    await expect(f.titles).toHaveText(["Example", "Older"]);
    await expect(f.tagsOf("Example")).toHaveText(["work", "reading"]);
    await expect(f.tagsOf("Older")).toHaveCount(0);
    await expect(f.tagButton("work")).toBeVisible();
    await expect(f.tagButton("reading")).toBeVisible();
    await expect(f.url).toHaveValue("");
    await expect(f.title).toHaveValue("");
    await expect(f.tags).toHaveValue("");
  });

  test("AC24: creating with `work,, reading ,` shows exactly `work` and `reading`, also after reload", async ({ page }) => {
    const f = ui(page);
    await addViaForm(page, { url: "https://example.com/", title: "Example", tags: "work,, reading ," });

    await expect(f.tagsOf("Example")).toHaveText(["work", "reading"]);
    await expect(f.url).toHaveValue("");
    await expect(f.title).toHaveValue("");
    await expect(f.tags).toHaveValue("");

    // What the server stored, not just what the page rendered from the POST response.
    await page.reload();
    await expect(f.tagsOf("Example")).toHaveText(["work", "reading"]);
  });

  test("AC26: a 31-character tag shows the server error under Tags and keeps the values", async ({ page }) => {
    const f = ui(page);
    const longTag = "x".repeat(31);
    await expect(page.getByText("No bookmarks yet.")).toBeVisible();
    const responsePromise = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/bookmarks",
    );
    await addViaForm(page, { url: "https://example.com/", title: "Example", tags: `ok, ${longTag}` });
    const response = await responsePromise;
    expect(response.status()).toBe(400);
    const tagsMessage = ((await response.json()) as ValidationError).error.fields.tags;
    expect(tagsMessage).toBeTruthy();

    // The server's fields.tags message is shown as-is (D20) and is part of the input's description.
    await expect(f.tags).toHaveAttribute("aria-invalid", "true");
    await expect(f.tags).toHaveAccessibleDescription(new RegExp(escapeRegExp(tagsMessage!)));
    const message = page.getByText(tagsMessage!, { exact: true });
    await expect(message).toBeVisible();
    // Shown under the Tags input.
    const inputBox = (await f.tags.boundingBox())!;
    const messageBox = (await message.boundingBox())!;
    expect(messageBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);

    await expect(f.url).toHaveValue("https://example.com/");
    await expect(f.title).toHaveValue("Example");
    await expect(f.tags).toHaveValue(`ok, ${longTag}`);
    // Nothing was created (D4).
    await expect(page.getByText("No bookmarks yet.")).toBeVisible();
    await expect(f.url).not.toHaveAttribute("aria-invalid", "true");
    await expect(f.title).not.toHaveAttribute("aria-invalid", "true");
  });

  test.describe("with the A/B/C fixture", () => {
    test.beforeEach(async ({ request, page }) => {
      await createAbcFixture(request);
      await page.reload();
      await expect(ui(page).titles).toHaveText(["C", "B", "A"]);
    });

    test("AC29, AC34, AC35, AC39, AC38: shows tags, filters by a clicked tag, switches and clears", async ({ page }) => {
      const f = ui(page);

      // AC29: tags in stored order, as "Filter by tag <tag>" buttons; unfiltered count is 3.
      await expect(f.tagsOf("A")).toHaveText(["work"]);
      await expect(f.tagsOf("B")).toHaveText(["home"]);
      await expect(f.tagsOf("C")).toHaveText(["Work", "home"]);
      await expect(f.tagButton("Work")).toHaveCount(1);
      await expect(f.count).toHaveText("3");
      await expect(f.filterStatus).toHaveText("");
      await expect(f.clearFilter).toHaveCount(0);

      // AC34: click A's `work` tag.
      const filtered = page.waitForRequest((r) => new URL(r.url()).pathname === "/bookmarks" && r.method() === "GET");
      await f.tagOn("A", "work").click();
      expect(new URL((await filtered).url()).searchParams.get("tag")).toBe("work");
      await expect(f.titles).toHaveText(["C", "A"]);
      await expect(f.filterStatus).toHaveText("Tag: work");
      await expect(f.clearFilter).toBeVisible();
      // AC35: the count shows only the matches.
      await expect(f.count).toHaveText("2");

      // AC39: click `home` on a shown bookmark (C) to switch the filter.
      await f.tagOn("C", "home").click();
      await expect(f.filterStatus).toHaveText("Tag: home");
      await expect(f.titles).toHaveText(["C", "B"]);
      await expect(f.count).toHaveText("2");

      // AC38: "Clear filter" brings back all 3.
      const unfiltered = page.waitForRequest((r) => new URL(r.url()).pathname === "/bookmarks" && r.method() === "GET");
      await f.clearFilter.click();
      expect(new URL((await unfiltered).url()).search).toBe("");
      await expect(f.titles).toHaveText(["C", "B", "A"]);
      await expect(f.filterStatus).toHaveText("");
      await expect(f.clearFilter).toHaveCount(0);
      await expect(f.count).toHaveText("3");
    });

    test("AC41, AC42: creating a matching bookmark keeps the filter; a non-matching one clears it", async ({ page }) => {
      const f = ui(page);
      await f.tagButton("work").click();
      await expect(f.titles).toHaveText(["C", "A"]);

      // AC41: `Work, news` matches `work` case-insensitively.
      await addViaForm(page, { url: "https://d.example/", title: "D", tags: "Work, news" });
      await expect(f.titles).toHaveText(["D", "C", "A"]);
      await expect(f.filterStatus).toHaveText("Tag: work");
      await expect(f.clearFilter).toBeVisible();
      await expect(f.count).toHaveText("3");
      await expect(f.tags).toHaveValue("");

      // AC42: `home` does not match, so the filter clears and the full list is shown.
      await addViaForm(page, { url: "https://e.example/", title: "E", tags: "home" });
      await expect(f.titles).toHaveText(["E", "D", "C", "B", "A"]);
      await expect(f.filterStatus).toHaveText("");
      await expect(f.clearFilter).toHaveCount(0);
      await expect(f.count).toHaveText("5");
    });

    test("AC42: creating a bookmark with no tags while filtered clears the filter", async ({ page }) => {
      const f = ui(page);
      await f.tagButton("work").click();
      await expect(f.titles).toHaveText(["C", "A"]);

      await addViaForm(page, { url: "https://e.example/", title: "E" });
      await expect(f.titles).toHaveText(["E", "C", "B", "A"]);
      await expect(f.filterStatus).toHaveText("");
      await expect(f.clearFilter).toHaveCount(0);
      await expect(f.tagsOf("E")).toHaveCount(0);
    });

    test("AC43: reloading while filtered shows the full, unfiltered list", async ({ page }) => {
      const f = ui(page);
      await f.tagButton("work").click();
      await expect(f.titles).toHaveText(["C", "A"]);
      await expect(f.filterStatus).toHaveText("Tag: work");

      await page.reload();
      await expect(f.titles).toHaveText(["C", "B", "A"]);
      await expect(f.filterStatus).toHaveText("");
      await expect(f.clearFilter).toHaveCount(0);
      await expect(f.count).toHaveText("3");
    });
  });

  test("AC40: deleting the last match while filtered shows the filtered empty state and keeps the filter", async ({
    page,
    request,
  }) => {
    const f = ui(page);
    await createBookmark(request, { url: "https://a.example/", title: "A", tags: ["work"] });
    await createBookmark(request, { url: "https://b.example/", title: "B", tags: ["home"] });
    await page.reload();
    await expect(f.titles).toHaveText(["B", "A"]);

    await f.tagButton("work").click();
    await expect(f.titles).toHaveText(["A"]);

    let dialogMessage = "";
    page.once("dialog", (dialog) => {
      dialogMessage = dialog.message();
      void dialog.accept();
    });
    await page.getByRole("button", { name: "Delete A", exact: true }).click();

    await expect(page.getByText("No bookmarks tagged “work”.")).toBeVisible();
    expect(dialogMessage).toBe('Delete "A"?');
    await expect(f.filterStatus).toHaveText("Tag: work");
    await expect(f.clearFilter).toBeVisible();
    await expect(page.getByText("No bookmarks yet.")).toHaveCount(0);
    await expect(f.savedList).toHaveCount(0);

    // The delete reached the server: the filtered list is still empty after the filter is re-requested.
    const res = await request.get(`${API_URL}/bookmarks?tag=work`);
    expect((await res.json()) as Bookmark[]).toEqual([]);

    await f.clearFilter.click();
    await expect(f.titles).toHaveText(["B"]);
  });
});

test.describe("pre-tags database (AC21)", () => {
  test("a server started on a pre-tags DB file lists the old bookmarks with no tags", async ({ page, request }) => {
    // API: the separate server (started on the fixture copy) answers with the old rows and empty tag lists.
    const res = await request.get(`${LEGACY_API_URL}/bookmarks`);
    expect(res.status()).toBe(200);
    const list = (await res.json()) as Bookmark[];
    expect(list.map((b) => [b.title, b.tags])).toEqual([
      ["Old B", []],
      ["Old A", []],
    ]);

    // UI: the Vite proxy only targets :3001, so send this page's /bookmarks requests to :3002.
    await page.route(
      (url) => url.pathname === "/bookmarks" || url.pathname.startsWith("/bookmarks/"),
      async (route) => {
        const target = new URL(route.request().url());
        const response = await route.fetch({ url: `${LEGACY_API_URL}${target.pathname}${target.search}` });
        await route.fulfill({ response });
      },
    );
    await page.goto("/");
    const f = ui(page);
    await expect(f.titles).toHaveText(["Old B", "Old A"]);
    await expect(f.anyTagButton).toHaveCount(0);
    await expect(f.filterStatus).toHaveText("");
  });
});

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
