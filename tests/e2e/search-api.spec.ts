// API-level end-to-end tests for specs/search.md (task 018), through Playwright's `request` fixture
// against the real server and SQLite (contracts/openapi.yaml v0.5.0). They live under tests/e2e, not
// tests/integration, because only tests/e2e has a runner (task 018, N5).
// State: every test starts from an empty list (beforeEach deletes all bookmarks through the API), then
// seeds the spec's A/B/C/D fixture where the AC asks for it. Every search value is percent-encoded with
// encodeURIComponent. Edge cases beyond the ones the spec lists are covered by the server tests (013, 014).
//
// AC22 (pre-search database, D27) starts its own server instance from inside the test, on a free port and
// a fresh v0.4.0-schema fixture DB (fixtures/make-pre-search-db.mjs), the same way favorites-api.spec.ts
// AC2 does (copied, not imported). The configured :3002 server uses a pre-tags DB, which has no tags or
// favorites. AC22 is also covered by server/src/db.test.ts ("openDb on a pre-search database file (AC22)").
// POSIX only: the AC22 test runs node_modules/.bin/tsx and kills the server's process group
// (process.kill(-pid)), neither of which works on Windows.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import type { Bookmark, ValidationError } from "../../contracts/types";
import { API_URL, createBookmark, deleteAllBookmarks } from "./helpers";
import { createSearchFixture, type SearchFixture } from "./search-helpers";

const repoRoot = resolve(__dirname, "../..");

type Extra = { tag?: string; favorite?: string };

/** Builds `?search=…[&tag=…][&favorite=…]`, every value percent-encoded. */
function q(search: string | undefined, extra: Extra = {}) {
  const parts: string[] = [];
  if (search !== undefined) parts.push(`search=${encodeURIComponent(search)}`);
  if (extra.tag !== undefined) parts.push(`tag=${encodeURIComponent(extra.tag)}`);
  if (extra.favorite !== undefined) parts.push(`favorite=${encodeURIComponent(extra.favorite)}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

async function list(request: APIRequestContext, query = "", base = API_URL) {
  const res = await request.get(`${base}/bookmarks${query}`);
  expect(res.status(), `GET /bookmarks${query}`).toBe(200);
  const body = (await res.json()) as Bookmark[];
  expect(Array.isArray(body)).toBe(true);
  for (const b of body) expect(typeof b.favorite, `favorite of ${b.title} is a strict boolean`).toBe("boolean");
  return body;
}

const search = (request: APIRequestContext, s: string, extra: Extra = {}) => list(request, q(s, extra));
const ids = (bs: Bookmark[]) => bs.map((b) => b.id);

/** Asserts the ValidationError shape: a non-empty message and a `fields` object of strings. */
async function expectValidationError(res: APIResponse, status: number) {
  expect(res.status()).toBe(status);
  const body = (await res.json()) as ValidationError;
  expect(Object.keys(body)).toEqual(["error"]);
  expect(typeof body.error.message).toBe("string");
  expect(body.error.message).not.toBe("");
  expect(typeof body.error.fields).toBe("object");
  expect(body.error.fields).not.toBeNull();
  for (const value of Object.values(body.error.fields)) expect(typeof value).toBe("string");
  return body.error;
}

test.describe("search API", () => {
  let f: SearchFixture;

  test.beforeEach(async ({ request }) => {
    await deleteAllBookmarks(request);
  });

  test.describe("with the A/B/C/D fixture", () => {
    test.beforeEach(async ({ request }) => {
      f = await createSearchFixture(request);
    });

    test("AC1: no search returns [D, C, B, A] with all tags and favorite state, as in v0.4.0", async ({ request }) => {
      const all = await list(request);
      // Identical to what the API returned when each bookmark was created (and D marked).
      expect(all).toEqual([f.D, f.C, f.B, f.A]);
      expect(all.map((b) => [b.title, b.tags, b.favorite])).toEqual([
        ["Weekend reading list", ["Reading"], true],
        ["100% Rust", ["work", "reading"], false],
        ["Pasta recipes", ["Recipes", "home"], false],
        ["React hooks guide", ["frontend"], false],
      ]);
    });

    test("AC2: search `react` returns exactly [A]", async ({ request }) => {
      expect(await search(request, "react")).toEqual([f.A]);
    });

    test("AC3: search `REACT` and `ReAcT` return exactly [A] (ASCII case-insensitive)", async ({ request }) => {
      expect(ids(await search(request, "REACT"))).toEqual([f.A.id]);
      expect(ids(await search(request, "ReAcT"))).toEqual([f.A.id]);
    });

    test("AC4: search `ecip` matches inside a word: exactly [B]", async ({ request }) => {
      expect(await search(request, "ecip")).toEqual([f.B]);
    });

    test("AC5: search `frontend` matches only A's tag: exactly [A]", async ({ request }) => {
      expect(await search(request, "frontend")).toEqual([f.A]);
    });

    test("AC6: search `cooking` matches only B's URL: exactly [B]", async ({ request }) => {
      expect(await search(request, "cooking")).toEqual([f.B]);
    });

    test("AC7: search `read` returns exactly [D, C] (title/tag and tag substring), all tags and favorite intact", async ({
      request,
    }) => {
      const res = await search(request, "read");
      expect(res).toEqual([f.D, f.C]);
      expect(res[0].favorite).toBe(true);
      expect(res[1].favorite).toBe(false);
      expect(res[1].tags).toEqual(["work", "reading"]);
    });

    test("AC8: search `  react  ` is trimmed: exactly [A]", async ({ request }) => {
      expect(ids(await search(request, "  react  "))).toEqual([f.A.id]);
    });

    test("AC9: an empty or whitespace-only search returns [D, C, B, A], the same as AC1", async ({ request }) => {
      const all = await list(request);
      expect(await search(request, "")).toEqual(all);
      expect(await search(request, "   ")).toEqual(all);
      expect(await search(request, " \t ")).toEqual(all);
      expect(ids(all)).toEqual([f.D.id, f.C.id, f.B.id, f.A.id]);
    });

    test("AC10: `pasta home` is [B], `pasta   home` is the same, `pasta work` is empty", async ({ request }) => {
      expect(await search(request, "pasta home")).toEqual([f.B]);
      expect(await search(request, "pasta   home")).toEqual([f.B]);
      expect(await search(request, "pasta work")).toEqual([]);
    });

    test("AC11: search `nope` returns an empty list", async ({ request }) => {
      expect(await search(request, "nope")).toEqual([]);
    });

    test("AC12: `%` and `100%` match literally: exactly [C]", async ({ request }) => {
      expect(await search(request, "%")).toEqual([f.C]);
      expect(await search(request, "100%")).toEqual([f.C]);
    });

    test("AC13: `_` matches literally ([C]); `r_st` is empty", async ({ request }) => {
      expect(await search(request, "_")).toEqual([f.C]);
      expect(await search(request, "r_st")).toEqual([]);
    });

    test("AC14: SQL/regex-significant values return empty lists and the data is intact afterwards", async ({
      request,
    }) => {
      for (const value of ["\\", "'", '"', "*", "[a]", ".*", "'; DROP TABLE bookmarks; --"]) {
        expect(await search(request, value), `search ${JSON.stringify(value)}`).toEqual([]);
      }
      expect(ids(await list(request))).toEqual([f.D.id, f.C.id, f.B.id, f.A.id]);
    });

    test("AC16: search `read` with tag `work` returns exactly [C]", async ({ request }) => {
      expect(await search(request, "read", { tag: "work" })).toEqual([f.C]);
    });

    test("AC17: search `read` with favorite=true returns exactly [D]", async ({ request }) => {
      expect(await search(request, "read", { favorite: "true" })).toEqual([f.D]);
    });

    test("AC18: `read` + tag `reading` + favorite=true is [D]; `read` + tag `work` + favorite=true is empty", async ({
      request,
    }) => {
      expect(await search(request, "read", { tag: "reading", favorite: "true" })).toEqual([f.D]);
      expect(await search(request, "read", { tag: "work", favorite: "true" })).toEqual([]);
      // Parameter order does not matter.
      const reordered = await list(request, `?favorite=true&tag=reading&search=${encodeURIComponent("read")}`);
      expect(reordered).toEqual([f.D]);
    });

    test("AC19: 200 code points (also padded with spaces) is 200; 201 after trimming is 400 with fields.search", async ({
      request,
    }) => {
      expect(await search(request, "a".repeat(200))).toEqual([]);
      expect(await search(request, `   ${"a".repeat(200)}   `)).toEqual([]);
      // Code points, not UTF-16 units: 200 emoji are 400 UTF-16 units and still accepted.
      expect(await search(request, "🎉".repeat(200))).toEqual([]);

      for (const value of ["a".repeat(201), `  ${"a".repeat(201)}  `, "🎉".repeat(201)]) {
        const res = await request.get(`${API_URL}/bookmarks${q(value)}`);
        const error = await expectValidationError(res, 400);
        expect(typeof error.fields.search).toBe("string");
        expect(error.fields.search).not.toBe("");
      }
    });

    test("AC23: search `https` matches the full stored URL: [D, C, B, A]", async ({ request }) => {
      expect(ids(await search(request, "https"))).toEqual([f.D.id, f.C.id, f.B.id, f.A.id]);
    });
  });

  test("AC15: characters that need encoding (`c++`, `q&a`, `50/50`, `café`, `🎉`) each find exactly one bookmark", async ({
    request,
  }) => {
    const cpp = await createBookmark(request, { url: "https://one.example/", title: "C++ tips" });
    const qa = await createBookmark(request, { url: "https://two.example/", title: "Q&A notes" });
    const split = await createBookmark(request, { url: "https://three.example/", title: "50/50 split" });
    const cafe = await createBookmark(request, { url: "https://four.example/", title: "Café 🎉 notes" });

    expect(await search(request, "c++")).toEqual([cpp]);
    expect(await search(request, "q&a")).toEqual([qa]);
    expect(await search(request, "50/50")).toEqual([split]);
    expect(await search(request, "café")).toEqual([cafe]);
    expect(await search(request, "🎉")).toEqual([cafe]);
    // Sanity check of the encoding: `c++` sent unencoded would arrive as `c  ` (just "c"), matching more.
    expect(q("c++")).toBe("?search=c%2B%2B");
  });

  test("AC20: a repeated or bracketed search parameter is a 400 with fields.search", async ({ request }) => {
    await createBookmark(request, { url: "https://a.example/", title: "a b" });
    for (const query of ["?search=a&search=b", "?search=a&search=a", "?search[x]=a", "?search[]=a"]) {
      const error = await expectValidationError(await request.get(`${API_URL}/bookmarks${query}`), 400);
      expect(typeof error.fields.search, query).toBe("string");
      expect(error.fields.search, query).not.toBe("");
    }
  });

  test("AC21: an invalid search and an invalid favorite set both fields.search and fields.favorite", async ({
    request,
  }) => {
    for (const query of ["?search=a&search=b&favorite=false", "?search[x]=a&favorite=TRUE"]) {
      const error = await expectValidationError(await request.get(`${API_URL}/bookmarks${query}`), 400);
      expect(typeof error.fields.search, query).toBe("string");
      expect(error.fields.search, query).not.toBe("");
      expect(typeof error.fields.favorite, query).toBe("string");
      expect(error.fields.favorite, query).not.toBe("");
    }
    // An over-long search with an invalid favorite also reports both.
    const error = await expectValidationError(
      await request.get(`${API_URL}/bookmarks${q("a".repeat(201), { favorite: "1" })}`),
      400,
    );
    expect(error.fields.search).toBeTruthy();
    expect(error.fields.favorite).toBeTruthy();
  });
});

test.describe("pre-search database (AC22)", () => {
  let server: ChildProcess | undefined;
  let dir: string | undefined;

  test.afterEach(async () => {
    try {
      if (server?.pid !== undefined && server.exitCode === null && server.signalCode === null) {
        const exited = new Promise((r) => server!.once("exit", r));
        try {
          // Detached, so this kills the whole group (tsx and the node process it starts).
          process.kill(-server.pid, "SIGTERM");
          await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))]);
        } catch {
          // The group is already gone (ESRCH).
        }
      }
    } finally {
      server = undefined;
      if (dir) rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  test("AC22: a server started on a v0.4.0 DB (tags, a favorite) searches the existing bookmarks", async ({
    request,
  }) => {
    dir = mkdtempSync(join(tmpdir(), "bookmarks-e2e-presearch-"));
    const dbFile = join(dir, "pre-search.db");
    execFileSync(process.execPath, [join(__dirname, "fixtures/make-pre-search-db.mjs"), dbFile], { cwd: repoRoot });

    const port = await freePort();
    const url = `http://localhost:${port}`;
    let output = "";
    server = spawn(join(repoRoot, "node_modules/.bin/tsx"), ["server/src/index.ts"], {
      cwd: repoRoot,
      env: { ...process.env, PORT: String(port), DB_PATH: dbFile },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (chunk) => (output += chunk));
    server.stderr?.on("data", (chunk) => (output += chunk));

    // It starts without error.
    await expect
      .poll(
        async () => {
          if (server!.exitCode !== null) throw new Error(`server exited (${server!.exitCode}):\n${output}`);
          try {
            return (await request.get(`${url}/health`)).status();
          } catch {
            return 0;
          }
        },
        { timeout: 20_000, message: "pre-search server did not become healthy" },
      )
      .toBe(200);

    const summary = (bs: Bookmark[]) => bs.map((b) => [b.title, b.url, b.createdAt, b.tags, b.favorite]);
    const NEWEST = [
      "Testing reading list",
      "https://pre-search-c.example/list",
      "2026-01-03T00:00:00.000Z",
      ["later"],
      true,
    ];
    const OLDEST = [
      "Old notes on testing",
      "https://pre-search-a.example/notes",
      "2026-01-01T00:00:00.000Z",
      ["work", "Reading"],
      false,
    ];

    // A word from existing titles: exactly the matching old bookmarks, newest first, tags and favorite intact.
    expect(summary(await list(request, q("testing"), url))).toEqual([NEWEST, OLDEST]);
    // A tag substring: `read` matches OLDEST only through its tag `Reading` (and NEWEST through its title).
    expect(summary(await list(request, q("read"), url))).toEqual([NEWEST, OLDEST]);
    // A tag-only match: `wor` is only in OLDEST's tag `work`.
    expect(summary(await list(request, q("wor"), url))).toEqual([OLDEST]);
    // search + favorite=true: only the favorite.
    expect(summary(await list(request, q("testing", { favorite: "true" }), url))).toEqual([NEWEST]);
    // Without a search the old list is unchanged.
    expect((await list(request, "", url)).map((b) => b.title)).toEqual([
      "Testing reading list",
      "Pasta recipes",
      "Old notes on testing",
    ]);
    expect(output).not.toMatch(/error/i);
  });
});

// Asks the OS for a free port, then releases it for the server. Another process could take the port in
// between; that race is small and acceptable here, because the server would then exit with EADDRINUSE and
// the health poll above fails at once with the server's output (no silent pass).
function freePort() {
  return new Promise<number>((resolvePort, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, () => {
      const address = srv.address();
      srv.close(() => (typeof address === "object" && address ? resolvePort(address.port) : reject(new Error("no port"))));
    });
  });
}
