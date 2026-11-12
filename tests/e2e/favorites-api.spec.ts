// API-level end-to-end tests for specs/favorites.md (task 012), through Playwright's `request`
// fixture against the real server and SQLite (contracts/openapi.yaml v0.4.0). They live under
// tests/e2e, not tests/integration, because only tests/e2e has a runner (task 012).
// State: every test starts from an empty list (beforeEach deletes all bookmarks through the API).
// Validation edge cases beyond the ones the spec lists are covered by the server tests (008, 009).
//
// AC2 (pre-favorites database) starts its own server instance from inside the test, on a free port
// and a fresh copy of a pre-favorites fixture DB (fixtures/make-pre-favorites-db.mjs), because the
// configured :3002 server uses a pre-tags DB, which has no tags to check. That keeps
// playwright.config.ts unchanged. AC2 is also covered by server/src/db.test.ts
// ("openDb on a pre-favorites database file (AC2)").
// POSIX only: the AC2 test runs node_modules/.bin/tsx and kills the server's process group
// (process.kill(-pid)), neither of which works on Windows.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import type { Bookmark, ValidationError } from "../../contracts/types";
import { API_URL, LEGACY_API_URL, createBookmark, deleteAllBookmarks, seedBookmark, setFavorite } from "./helpers";

const repoRoot = resolve(__dirname, "../..");

async function list(request: APIRequestContext, query = "") {
  const res = await request.get(`${API_URL}/bookmarks${query}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as Bookmark[];
}

function patch(request: APIRequestContext, id: number | string, data?: unknown) {
  return request.patch(`${API_URL}/bookmarks/${id}`, data === undefined ? {} : { data });
}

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

const summary = (list: Bookmark[]) => list.map((b) => [b.title, b.favorite]);

test.describe("favorites API", () => {
  test.beforeEach(async ({ request }) => {
    await deleteAllBookmarks(request);
  });

  test("AC1: a created bookmark is not a favorite, in the POST response and in GET", async ({ request }) => {
    const res = await request.post(`${API_URL}/bookmarks`, { data: { url: "https://a.example/", title: "A" } });
    expect(res.status()).toBe(201);
    const created = (await res.json()) as Bookmark;
    expect(created.favorite).toBe(false);

    const all = await list(request);
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(created.id);
    expect(all[0].favorite).toBe(false);
  });

  test("AC3: marking A returns it as a favorite and changes nothing else", async ({ request }) => {
    const a = await createBookmark(request, { url: "https://a.example/", title: "A", tags: ["work"] });
    expect(a.favorite).toBe(false);

    const res = await patch(request, a.id, { favorite: true });
    expect(res.status()).toBe(200);
    expect((await res.json()) as Bookmark).toEqual({ ...a, favorite: true });

    const all = await list(request);
    expect(all).toEqual([{ ...a, favorite: true }]);
    expect(all[0].favorite).toBe(true);
    expect(all[0].tags).toEqual(["work"]);
  });

  test("AC4: unmarking a favorite returns it as not a favorite", async ({ request }) => {
    const a = await seedBookmark(request, { url: "https://a.example/", title: "A", tags: ["work"], favorite: true });
    expect(a.favorite).toBe(true);

    const res = await patch(request, a.id, { favorite: false });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as Bookmark;
    expect(body.favorite).toBe(false);
    expect(body).toEqual({ ...a, favorite: false });

    expect(await list(request)).toEqual([{ ...a, favorite: false }]);
  });

  test("AC5: marking a favorite again and unmarking a non-favorite both succeed and change nothing", async ({
    request,
  }) => {
    const a = await seedBookmark(request, { url: "https://a.example/", title: "A", favorite: true });
    const b = await createBookmark(request, { url: "https://b.example/", title: "B" });

    const again = await patch(request, a.id, { favorite: true });
    expect(again.status()).toBe(200);
    expect(((await again.json()) as Bookmark).favorite).toBe(true);

    const unmarkB = await patch(request, b.id, { favorite: false });
    expect(unmarkB.status()).toBe(200);
    expect(((await unmarkB.json()) as Bookmark).favorite).toBe(false);

    expect(await list(request)).toEqual([b, a]);
    expect(summary(await list(request))).toEqual([
      ["B", false],
      ["A", true],
    ]);
  });

  test("AC6: marking the oldest bookmark does not move it; the list stays newest first", async ({ request }) => {
    const a = await createBookmark(request, { url: "https://a.example/", title: "A" });
    const b = await createBookmark(request, { url: "https://b.example/", title: "B" });
    const c = await createBookmark(request, { url: "https://c.example/", title: "C" });
    await setFavorite(request, a.id, true);

    const all = await list(request);
    expect(all.map((x) => x.id)).toEqual([c.id, b.id, a.id]);
    expect(summary(all)).toEqual([
      ["C", false],
      ["B", false],
      ["A", true],
    ]);
  });

  test("AC7: marking or unmarking a missing id returns 404 with empty fields and changes nothing", async ({
    request,
  }) => {
    await seedBookmark(request, { url: "https://a.example/", title: "A", favorite: true });
    await createBookmark(request, { url: "https://b.example/", title: "B" });
    const before = await list(request);
    expect(before.some((b) => b.id === 999)).toBe(false);

    for (const favorite of [true, false]) {
      const error = await expectValidationError(await patch(request, 999, { favorite }), 404);
      expect(error.fields).toEqual({});
    }
    expect(await list(request)).toEqual(before);
  });

  test("AC8: ids 0, -1 and abc return 400 with fields.id", async ({ request }) => {
    for (const id of ["0", "-1", "abc"]) {
      for (const favorite of [true, false]) {
        const error = await expectValidationError(await patch(request, id, { favorite }), 400);
        expect(error.fields.id, `PATCH /bookmarks/${id} {favorite: ${favorite}}`).toEqual(expect.any(String));
        expect(error.fields.id).not.toBe("");
      }
    }
  });

  test('AC9: favorite "true", 1, null, missing, or no body returns 400 with fields.favorite and changes nothing', async ({
    request,
  }) => {
    const a = await createBookmark(request, { url: "https://a.example/", title: "A" });
    const bodies: [string, unknown][] = [
      ['"true"', { favorite: "true" }],
      ["1", { favorite: 1 }],
      ["null", { favorite: null }],
      ["missing key", {}],
      ["no body", undefined],
    ];
    for (const [label, data] of bodies) {
      const error = await expectValidationError(await patch(request, a.id, data), 400);
      expect(error.fields.favorite, label).toEqual(expect.any(String));
      expect(error.fields.favorite, label).not.toBe("");
    }
    const all = await list(request);
    expect(all).toEqual([a]);
    expect(all[0].favorite).toBe(false);
  });

  test("AC10: favorites only returns exactly the favorites, newest first, with all their tags", async ({ request }) => {
    const a = await seedBookmark(request, { url: "https://a.example/", title: "A", tags: ["work", "x"], favorite: true });
    await createBookmark(request, { url: "https://b.example/", title: "B", tags: ["work"] });
    const c = await seedBookmark(request, { url: "https://c.example/", title: "C", tags: ["home"], favorite: true });

    const favorites = await list(request, "?favorite=true");
    expect(favorites).toEqual([c, a]);
    for (const b of favorites) expect(b.favorite).toBe(true);
    expect(favorites.map((b) => b.tags)).toEqual([["home"], ["work", "x"]]);
  });

  test("AC11: favorites only with no favorites returns an empty list", async ({ request }) => {
    await createBookmark(request, { url: "https://a.example/", title: "A" });
    await createBookmark(request, { url: "https://b.example/", title: "B" });
    expect(await list(request, "?favorite=true")).toEqual([]);
  });

  test.describe("with the AC12 fixture", () => {
    let a: Bookmark, b: Bookmark, c: Bookmark, d: Bookmark;
    test.beforeEach(async ({ request }) => {
      a = await seedBookmark(request, { url: "https://a.example/", title: "A", tags: ["work"], favorite: true });
      b = await seedBookmark(request, { url: "https://b.example/", title: "B", tags: ["work"] });
      c = await seedBookmark(request, { url: "https://c.example/", title: "C", tags: ["home"], favorite: true });
      d = await seedBookmark(request, { url: "https://d.example/", title: "D", tags: ["Work"], favorite: true });
    });

    test("AC12: favorites only with tag work returns exactly [D, A]", async ({ request }) => {
      expect(await list(request, "?favorite=true&tag=work")).toEqual([d, a]);
      // Parameter order does not matter.
      expect(await list(request, "?tag=work&favorite=true")).toEqual([d, a]);
    });

    test("AC13: favorites only with tag nope returns an empty list", async ({ request }) => {
      expect(await list(request, "?favorite=true&tag=nope")).toEqual([]);
    });

    test("AC14: tag work without favorites only returns [D, B, A] with their favorite states", async ({ request }) => {
      const all = await list(request, "?tag=work");
      expect(all).toEqual([d, b, a]);
      expect(summary(all)).toEqual([
        ["D", true],
        ["B", false],
        ["A", true],
      ]);
      expect(c.favorite).toBe(true);
    });
  });

  test("AC15: deleting a favorite removes it from favorites; re-creating its url gives a non-favorite", async ({
    request,
  }) => {
    const a = await seedBookmark(request, { url: "https://a.example/", title: "A", tags: ["work"], favorite: true });
    const other = await seedBookmark(request, { url: "https://o.example/", title: "Other", favorite: true });

    const del = await request.delete(`${API_URL}/bookmarks/${a.id}`);
    expect(del.status()).toBe(204);
    expect(await list(request, "?favorite=true")).toEqual([other]);

    const res = await request.post(`${API_URL}/bookmarks`, { data: { url: a.url, title: a.title } });
    expect(res.status()).toBe(201);
    const again = (await res.json()) as Bookmark;
    expect(again.favorite).toBe(false);
    expect(again.id).not.toBe(a.id);
    expect(await list(request, "?favorite=true")).toEqual([other]);
  });
});

test.describe("pre-favorites database (AC2)", () => {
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

  test("AC2: a server started on a pre-favorites DB lists the old bookmarks, not favorites, tags unchanged", async ({
    request,
  }) => {
    dir = mkdtempSync(join(tmpdir(), "bookmarks-e2e-prefav-"));
    const dbFile = join(dir, "pre-favorites.db");
    execFileSync(process.execPath, [join(__dirname, "fixtures/make-pre-favorites-db.mjs"), dbFile], { cwd: repoRoot });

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
        { timeout: 20_000, message: "pre-favorites server did not become healthy" },
      )
      .toBe(200);

    const res = await request.get(`${url}/bookmarks`);
    expect(res.status()).toBe(200);
    const all = (await res.json()) as Bookmark[];
    expect(all.map((b) => [b.title, b.url, b.createdAt, b.tags, b.favorite])).toEqual([
      ["Pre B", "https://pre-fav-b.example/", "2026-01-02T00:00:00.000Z", [], false],
      ["Pre A", "https://pre-fav-a.example/", "2026-01-01T00:00:00.000Z", ["work", "Reading"], false],
    ]);
    expect(await (await request.get(`${url}/bookmarks?favorite=true`)).json()).toEqual([]);
    expect(output).not.toMatch(/error/i);
  });

  test("AC2: the configured pre-tags server (even older DB) also lists its bookmarks as not favorites", async ({
    request,
  }) => {
    const res = await request.get(`${LEGACY_API_URL}/bookmarks`);
    expect(res.status()).toBe(200);
    const all = (await res.json()) as Bookmark[];
    // Rows from fixtures/make-pre-tags-db.mjs; bookmark-tags.spec.ts only reads this server.
    expect(all.map((b) => [b.title, b.tags, b.favorite])).toEqual([
      ["Old B", [], false],
      ["Old A", [], false],
    ]);
  });
});

// Asks the OS for a free port, then releases it for the server. Another process could take the port
// in between; that race is small and acceptable here, because the server would then exit with
// EADDRINUSE and the health poll above fails at once with the server's output (no silent pass).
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
