import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db);
});

afterEach(() => {
  vi.useRealTimers();
});

const create = (body: unknown) => request(app).post("/bookmarks").send(body as object);

describe("POST /bookmarks", () => {
  it("creates a bookmark and returns 201 with it", async () => {
    const res = await create({ url: "https://example.com", title: "Example" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: 1,
      url: "https://example.com",
      title: "Example",
      createdAt: expect.any(String),
      tags: [],
      favorite: false,
    });
    expect(new Date(res.body.createdAt).toISOString()).toBe(res.body.createdAt);
  });

  it("trims url and title", async () => {
    const res = await create({ url: "  http://example.com/a  ", title: "  Hi  " });
    expect(res.status).toBe(201);
    expect(res.body.url).toBe("http://example.com/a");
    expect(res.body.title).toBe("Hi");
  });

  it("does not otherwise normalize the url", async () => {
    const res = await create({ url: "HTTPS://Example.com", title: "x" });
    expect(res.body.url).toBe("HTTPS://Example.com");
  });

  it("allows duplicates", async () => {
    await create({ url: "https://example.com", title: "A" });
    const res = await create({ url: "https://example.com", title: "A" });
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(2);
  });

  it.each([
    ["missing", undefined],
    ["not a string", 42],
    ["empty", "   "],
    ["not a URL", "not a url"],
    ["ftp", "ftp://example.com"],
    ["javascript", "javascript:alert(1)"],
  ])("rejects a url that is %s", async (_label, url) => {
    const res = await create({ url, title: "ok" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { message: expect.any(String), fields: { url: expect.any(String) } },
    });
  });

  it.each([
    ["missing", undefined],
    ["not a string", 7],
    ["blank after trimming", "   "],
    ["201 characters", "a".repeat(201)],
  ])("rejects a title that is %s", async (_label, title) => {
    const res = await create({ url: "https://example.com", title });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ title: expect.any(String) });
  });

  it("accepts a 200-character title, counting characters not UTF-16 units", async () => {
    expect((await create({ url: "https://a.com", title: "a".repeat(200) })).status).toBe(201);
    // Each emoji is one character but two UTF-16 code units.
    expect((await create({ url: "https://a.com", title: "😀".repeat(200) })).status).toBe(201);
    expect((await create({ url: "https://a.com", title: "😀".repeat(201) })).status).toBe(400);
  });

  it("checks the title length after trimming", async () => {
    const res = await create({ url: "https://a.com", title: `  ${"a".repeat(200)}  ` });
    expect(res.status).toBe(201);
  });

  it("reports every invalid field at once", async () => {
    const res = await create({});
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(["title", "url"]);
  });

  it("rejects a body that is not an object", async () => {
    const res = await create([]);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: expect.any(String), fields: {} } });
  });

  it.each(["null", '"x"', "1"])("rejects a JSON %s body as not an object and creates nothing", async (raw) => {
    const res = await request(app)
      .post("/bookmarks")
      .set("Content-Type", "application/json")
      .send(raw);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: "Request body must be a JSON object", fields: {} } });
    expect((await request(app).get("/bookmarks")).body).toEqual([]);
  });

  it.each(["{not json", "nul", "'x'", "[1,"])("returns 'Request body must be valid JSON' for malformed body %s", async (raw) => {
    const res = await request(app)
      .post("/bookmarks")
      .set("Content-Type", "application/json")
      .send(raw);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: "Request body must be valid JSON", fields: {} } });
  });

  it("returns the contract error shape for malformed JSON", async () => {
    const res = await request(app)
      .post("/bookmarks")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: expect.any(String), fields: {} } });
  });
});

describe("POST /bookmarks with tags", () => {
  const valid = { url: "https://example.com", title: "Example" };
  const createTags = (tags: unknown) => create({ ...valid, tags });
  const list = async () => (await request(app).get("/bookmarks")).body;
  const tags10 = Array.from({ length: 10 }, (_, i) => `t${i}`);

  it("AC1: no tags field gives an empty tag list", async () => {
    const res = await create(valid);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual([]);
  });

  it("AC1: an empty tag list is accepted", async () => {
    const res = await createTags([]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual([]);
  });

  it("AC2: stores tags in the order sent", async () => {
    const res = await createTags(["work", "reading"]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(["work", "reading"]);
  });

  it("AC3: GET returns the bookmark's tags", async () => {
    await createTags(["work", "reading"]);
    expect((await list())[0].tags).toEqual(["work", "reading"]);
  });

  it("AC4: trims each tag", async () => {
    const res = await createTags([" work ", "  reading"]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(["work", "reading"]);
  });

  it("AC5: drops blank tags", async () => {
    const res = await createTags(["work", "", "   "]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(["work"]);
  });

  it("AC6: only blank tags gives an empty list", async () => {
    const res = await createTags(["", "  "]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual([]);
  });

  it("AC7: merges case-insensitive duplicates, keeping the first spelling", async () => {
    const res = await createTags(["Work", "work", "WORK", "home"]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(["Work", "home"]);
    expect((await list())[0].tags).toEqual(["Work", "home"]);
  });

  it("AC7: compares duplicates after trimming", async () => {
    const res = await createTags([" Work", "work "]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(["Work"]);
  });

  it("AC8: rejects 11 distinct tags and creates nothing", async () => {
    const res = await createTags([...tags10, "t10"]);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { message: expect.any(String), fields: { tags: expect.stringMatching(/.+/) } },
    });
    expect(await list()).toEqual([]);
  });

  it("AC9: applies the 10-tag limit after normalization", async () => {
    const res = await createTags([...tags10, " ", "T0"]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(tags10);
    expect((await list())[0].tags).toEqual(tags10);
  });

  it("AC10: accepts a 30-character tag (after trimming)", async () => {
    const res = await createTags([`  ${"a".repeat(30)}  `]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(["a".repeat(30)]);
  });

  it("AC10: rejects a 31-character tag and creates nothing", async () => {
    const res = await createTags(["a".repeat(31)]);
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ tags: expect.any(String) });
    expect(await list()).toEqual([]);
  });

  it("AC11: counts code points, so 30 one-code-point emoji fit", async () => {
    const emoji = "\u{1F600}".repeat(30);
    const res = await createTags([`  ${emoji}  `]);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual([emoji]);
  });

  it("AC12: rejects a tag containing a comma and creates nothing", async () => {
    const res = await createTags(["a,b"]);
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ tags: expect.any(String) });
    expect(await list()).toEqual([]);
  });

  it("AC13: allows spaces, # and Unicode inside tags", async () => {
    const tags = ["machine learning", "#c++", "café"];
    const res = await createTags(tags);
    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(tags);
    expect((await list())[0].tags).toEqual(tags);
  });

  it.each([
    ["a string", "work"],
    ["a list of non-strings", [1, 2]],
    ["a list mixing strings and non-strings", ["work", 2]],
    ["null", null],
  ])("AC14: rejects tags that are %s and creates nothing", async (_label, tags) => {
    const res = await createTags(tags);
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ tags: expect.any(String) });
    expect(await list()).toEqual([]);
  });

  it("AC15: reports url and tags errors together and creates nothing", async () => {
    const res = await create({ url: "not a url", title: "x", tags: ["a,b"] });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ url: expect.any(String), tags: expect.any(String) });
    expect(await list()).toEqual([]);
  });

  it("AC15: reports url, title and tags errors together", async () => {
    const res = await create({ url: "bad", title: "", tags: ["a,b"] });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(["tags", "title", "url"]);
    expect(await list()).toEqual([]);
  });

  it("leaves no bookmark behind if saving its tags fails", async () => {
    db.exec("CREATE TRIGGER fail_tags BEFORE INSERT ON bookmark_tags BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const res = await createTags(["z"]);
    expect(res.status).toBe(500);
    expect(await list()).toEqual([]);
  });
});

describe("GET /bookmarks?tag=", () => {
  const filter = (query: string) => request(app).get(`/bookmarks${query}`);
  const titles = (body: { title: string }[]) => body.map((b) => b.title);

  // AC16 fixture: A (work, oldest), B (home), C (Work, home, newest). Ids break any createdAt tie.
  beforeEach(async () => {
    await create({ url: "https://a.com", title: "A", tags: ["work"] });
    await create({ url: "https://b.com", title: "B", tags: ["home"] });
    await create({ url: "https://c.com", title: "C", tags: ["Work", "home"] });
  });

  it("AC16: returns only bookmarks with the tag, newest first, with all their tags", async () => {
    const res = await filter("?tag=work");
    expect(res.status).toBe(200);
    expect(res.body.map((b: { title: string; tags: string[] }) => [b.title, b.tags])).toEqual([
      ["C", ["Work", "home"]],
      ["A", ["work"]],
    ]);
  });

  it("AC17: ignores case", async () => {
    const res = await filter("?tag=WORK");
    expect(res.status).toBe(200);
    expect(titles(res.body)).toEqual(["C", "A"]);
  });

  it("AC18: an unknown tag returns an empty list", async () => {
    const res = await filter("?tag=nope");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("AC19: no filter returns every bookmark with its tags", async () => {
    const res = await filter("");
    expect(res.status).toBe(200);
    expect(res.body.map((b: { title: string; tags: string[] }) => [b.title, b.tags])).toEqual([
      ["C", ["Work", "home"]],
      ["B", ["home"]],
      ["A", ["work"]],
    ]);
  });

  it("leaves untagged bookmarks out of a filtered list", async () => {
    await create({ url: "https://e.com", title: "E" });
    expect(titles((await filter("?tag=work")).body)).toEqual(["C", "A"]);
    const all = (await filter("")).body;
    expect(titles(all)).toEqual(["E", "C", "B", "A"]);
    expect(all[0].tags).toEqual([]);
  });

  it.each(["?tag=", "?tag=%20%20"])("%s (blank) returns the full list", async (query) => {
    const res = await filter(query);
    expect(res.status).toBe(200);
    expect(titles(res.body)).toEqual(["C", "B", "A"]);
  });

  it("trims the tag", async () => {
    expect(titles((await filter("?tag=%20work%20")).body)).toEqual(["C", "A"]);
  });

  it("matches exactly, not by prefix", async () => {
    const res = await filter("?tag=wor");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("matches tags with special characters", async () => {
    await create({ url: "https://d.com", title: "D", tags: ["#c++", "a&b c"] });
    expect(titles((await filter("?tag=%23c%2B%2B")).body)).toEqual(["D"]);
    expect(titles((await filter("?tag=a%26b%20c")).body)).toEqual(["D"]);
  });

  // %25 and _ome would match if the filter used LIKE.
  it.each(["?tag=a,b", `?tag=${"a".repeat(31)}`, "?tag=%25", "?tag=_ome"])("returns 200 [] for a value that can't be a tag: %s", async (query) => {
    const res = await filter(query);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  // A repeat with one blank value is still a repeat, not "no filter".
  it.each(["?tag=work&tag=home", "?tag[x]=work", "?tag[]=work", "?tag=work&tag="])("returns 400 for %s", async (query) => {
    const res = await filter(query);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: expect.any(String), fields: { tag: expect.any(String) } } });
  });
});

describe("DELETE /bookmarks/:id", () => {
  const remove = (id: string | number) => request(app).delete(`/bookmarks/${id}`);

  it("deletes the bookmark and returns 204 with no body", async () => {
    await create({ url: "https://a.com", title: "keep" });
    await create({ url: "https://b.com", title: "drop" });

    const res = await remove(2);
    expect(res.status).toBe(204);
    expect(res.text).toBe("");

    const list = await request(app).get("/bookmarks");
    expect(list.body.map((b: { title: string }) => b.title)).toEqual(["keep"]);
  });

  it("AC20: removes the bookmark's tags, so the filter no longer finds it", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A", tags: ["work", "home"] })).body;
    const { id: otherId } = (await create({ url: "https://b.com", title: "B", tags: ["home"] })).body;

    expect((await remove(id)).status).toBe(204);
    const res = await request(app).get("/bookmarks?tag=work");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    expect(db.prepare("SELECT bookmark_id, tag FROM bookmark_tags").all()).toEqual([{ bookmark_id: otherId, tag: "home" }]);
  });

  it("returns 404 for an id that does not exist", async () => {
    const res = await remove(99);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { message: expect.any(String), fields: {} } });
  });

  it("returns 404 when deleting the same bookmark twice", async () => {
    await create({ url: "https://a.com", title: "x" });
    expect((await remove(1)).status).toBe(204);
    expect((await remove(1)).status).toBe(404);
  });

  it.each(["abc", "0", "-1", "1.5", "1e2", "01"])("returns 400 for id %s", async (id) => {
    const res = await remove(id);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: expect.any(String), fields: { id: expect.any(String) } } });
  });
});

describe("GET /bookmarks", () => {
  it("returns an empty list", async () => {
    const res = await request(app).get("/bookmarks");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("returns bookmarks newest first, ties broken by id descending", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    await create({ url: "https://a.com", title: "old" });
    vi.setSystemTime(new Date("2026-01-02T00:00:00.000Z"));
    await create({ url: "https://b.com", title: "tie 1" });
    await create({ url: "https://c.com", title: "tie 2" });

    const res = await request(app).get("/bookmarks");
    expect(res.body.map((b: { title: string }) => b.title)).toEqual(["tie 2", "tie 1", "old"]);
    expect(res.body[2]).toEqual({
      id: 1,
      url: "https://a.com",
      title: "old",
      createdAt: "2026-01-01T00:00:00.000Z",
      tags: [],
      favorite: false,
    });
  });

  it("AC19: returns every bookmark with its tags, newest first", async () => {
    await create({ url: "https://a.com", title: "A", tags: ["work"] });
    await create({ url: "https://b.com", title: "B", tags: ["home"] });
    await create({ url: "https://c.com", title: "C", tags: ["Work", "home"] });
    await create({ url: "https://d.com", title: "D" });

    const res = await request(app).get("/bookmarks");
    expect(res.status).toBe(200);
    expect(res.body.map((b: { title: string; tags: string[] }) => [b.title, b.tags])).toEqual([
      ["D", []],
      ["C", ["Work", "home"]],
      ["B", ["home"]],
      ["A", ["work"]],
    ]);
  });
});

describe("favorite field and PATCH /bookmarks/:id", () => {
  type Item = { id: number; title: string; favorite: boolean };
  const list = async () => (await request(app).get("/bookmarks")).body as Item[];
  const patch = (id: string | number, body?: unknown) => {
    const req = request(app).patch(`/bookmarks/${id}`);
    return body === undefined ? req : req.send(body as object);
  };
  const byId = async (id: number) => (await list()).find((b) => b.id === id);

  it("AC1: a new bookmark is not a favorite in POST and GET", async () => {
    const res = await create({ url: "https://a.com", title: "A" });
    expect(res.status).toBe(201);
    expect(res.body.favorite).toBe(false);
    const [listed] = await list();
    expect(listed.favorite).toBe(false);
  });

  it("AC1 (D1): a favorite key in the POST body is ignored", async () => {
    const res = await create({ url: "https://a.com", title: "A", favorite: true });
    expect(res.status).toBe(201);
    expect(res.body.favorite).toBe(false);
    expect((await list())[0].favorite).toBe(false);
  });

  it("AC3: marks a favorite and changes nothing else", async () => {
    const created = (await create({ url: "https://a.com", title: "A", tags: ["work"] })).body;
    const before = (await list())[0];

    const res = await patch(created.id, { favorite: true });
    expect(res.status).toBe(200);
    expect(res.body.favorite).toBe(true);
    expect(res.body).toEqual({ ...before, favorite: true });

    const after = await list();
    expect(after).toHaveLength(1);
    expect(after[0].favorite).toBe(true);
    expect(after[0]).toEqual({
      id: created.id,
      url: "https://a.com",
      title: "A",
      tags: ["work"],
      createdAt: created.createdAt,
      favorite: true,
    });
  });

  it("returns the bookmark's tags in position order", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A", tags: ["z", "a", "M"] })).body;
    const res = await patch(id, { favorite: true });
    expect(res.body.tags).toEqual(["z", "a", "M"]);
  });

  it("AC4: unmarks a favorite", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;
    await patch(id, { favorite: true });

    const res = await patch(id, { favorite: false });
    expect(res.status).toBe(200);
    expect(res.body.favorite).toBe(false);
    expect((await byId(id))?.favorite).toBe(false);
  });

  it("AC5: marking a favorite again is 200 and it stays a favorite", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;
    expect((await patch(id, { favorite: true })).status).toBe(200);

    const res = await patch(id, { favorite: true });
    expect(res.status).toBe(200);
    expect(res.body.favorite).toBe(true);
    expect((await byId(id))?.favorite).toBe(true);
  });

  it("AC5: unmarking a non-favorite is 200 and it stays not a favorite", async () => {
    const { id } = (await create({ url: "https://b.com", title: "B" })).body;

    const res = await patch(id, { favorite: false });
    expect(res.status).toBe(200);
    expect(res.body.favorite).toBe(false);
    expect((await byId(id))?.favorite).toBe(false);
  });

  it("AC6: marking does not move the bookmark and only it becomes a favorite", async () => {
    const a = (await create({ url: "https://a.com", title: "A" })).body;
    await create({ url: "https://b.com", title: "B" });
    await create({ url: "https://c.com", title: "C" });

    expect((await patch(a.id, { favorite: true })).status).toBe(200);

    const res = await request(app).get("/bookmarks");
    expect(res.status).toBe(200);
    expect(res.body.map((b: Item) => b.title)).toEqual(["C", "B", "A"]);
    expect(res.body.map((b: Item) => b.favorite)).toEqual([false, false, true]);
  });

  it.each([true, false])("AC7: PATCH an unknown id with favorite %s is 404 and changes nothing", async (favorite) => {
    await create({ url: "https://a.com", title: "A", tags: ["work"] });
    const before = await list();

    const res = await patch(999, { favorite });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { message: "Bookmark not found", fields: {} } });
    expect(await list()).toEqual(before);
  });

  it("AC7: PATCH a deleted bookmark is 404", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;
    await create({ url: "https://b.com", title: "B" });
    await request(app).delete(`/bookmarks/${id}`);
    const before = await list();

    const res = await patch(id, { favorite: true });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { message: "Bookmark not found", fields: {} } });
    expect(await list()).toEqual(before);
    expect(before.map((b) => [b.title, b.favorite])).toEqual([["B", false]]);
  });

  it.each(["0", "-1", "abc", "1.5", "1e2", "01"])("AC8: id %s is 400 with fields.id", async (id) => {
    await create({ url: "https://a.com", title: "A" });
    for (const favorite of [true, false]) {
      const res = await patch(id, { favorite });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: { message: "Validation failed", fields: { id: "Id must be a positive integer" } },
      });
    }
    expect((await list())[0].favorite).toBe(false);
  });

  it.each([
    ["the string \"true\"", { favorite: "true" }],
    ["the number 1", { favorite: 1 }],
    ["null", { favorite: null }],
    ["a missing key", {}],
    ["no body at all", undefined],
  ])("AC9: favorite as %s is 400 with fields.favorite and changes nothing", async (_label, body) => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;

    const res = await patch(id, body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { message: "Validation failed", fields: { favorite: "Favorite must be true or false" } },
    });
    expect((await byId(id))?.favorite).toBe(false);
  });

  it("AC9: extra keys are 400 at the root and change nothing", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;

    const res = await patch(id, { favorite: true, title: "x" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: "Only favorite can be changed", fields: {} } });
    const after = await byId(id);
    expect(after?.favorite).toBe(false);
    expect(after?.title).toBe("A");
  });

  it("AC9: a body that is not an object is 400 at the root", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;

    const res = await patch(id, []);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: "Request body must be a JSON object", fields: {} } });
    expect((await byId(id))?.favorite).toBe(false);
  });

  it("AC9: a bad favorite plus an extra key gives both the root message and fields.favorite", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;

    const res = await patch(id, { favorite: "x", extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { message: "Only favorite can be changed", fields: { favorite: "Favorite must be true or false" } },
    });
    expect((await byId(id))?.favorite).toBe(false);
  });

  it.each(["null", '"x"', "1", "true", "  null  "])(
    "AC9: a JSON %s body is 400 'Request body must be a JSON object' and changes nothing",
    async (raw) => {
      const { id } = (await create({ url: "https://a.com", title: "A" })).body;
      const res = await request(app)
        .patch(`/bookmarks/${id}`)
        .set("Content-Type", "application/json")
        .send(raw);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: { message: "Request body must be a JSON object", fields: {} } });
      expect((await byId(id))?.favorite).toBe(false);
    },
  );

  it("AC9: malformed JSON is 400 with the contract shape", async () => {
    const { id } = (await create({ url: "https://a.com", title: "A" })).body;
    const res = await request(app)
      .patch(`/bookmarks/${id}`)
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { message: "Request body must be valid JSON", fields: {} } });
    expect((await byId(id))?.favorite).toBe(false);
  });

  it("AC8, AC9: a bad id and a bad body are reported together", async () => {
    const res = await patch("abc", { favorite: "true" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: {
        message: "Validation failed",
        fields: { id: "Id must be a positive integer", favorite: "Favorite must be true or false" },
      },
    });
  });

  it("validates before the 404 check", async () => {
    const res = await patch(999, { favorite: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ favorite: "Favorite must be true or false" });
  });
});

describe("GET /bookmarks?favorite=", () => {
  type Item = { id: number; title: string; tags: string[]; favorite: boolean };
  const get = (query: string) => request(app).get(`/bookmarks${query}`);
  const star = (id: number) => request(app).patch(`/bookmarks/${id}`).send({ favorite: true });
  const summary = (body: Item[]) => body.map((b) => [b.title, b.favorite, b.tags]);
  const titles = (body: Item[]) => body.map((b) => b.title);
  const add = async (title: string, tags: string[], favorite: boolean) => {
    const { body } = await create({ url: `https://${title.toLowerCase()}.com`, title, tags });
    if (favorite) expect((await star(body.id)).status).toBe(200);
    return body as Item;
  };

  it("AC10: returns only favorites, newest first, each with all its tags", async () => {
    await add("A", ["work", "home"], true);
    await add("B", ["work"], false);
    await add("C", [], true);

    const res = await get("?favorite=true");
    expect(res.status).toBe(200);
    expect(summary(res.body)).toEqual([
      ["C", true, []],
      ["A", true, ["work", "home"]],
    ]);
  });

  it("AC11: no favorites gives 200 []", async () => {
    await add("A", ["work"], false);
    await add("B", [], false);

    const res = await get("?favorite=true");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  describe("combined with tag (AC12 fixture)", () => {
    // A (fav, work, oldest), B (not, work), C (fav, home), D (fav, Work, newest).
    beforeEach(async () => {
      await add("A", ["work"], true);
      await add("B", ["work"], false);
      await add("C", ["home"], true);
      await add("D", ["Work"], true);
    });

    it.each(["?favorite=true&tag=work", "?tag=work&favorite=true"])(
      "AC12: %s returns favorites with the tag (AND), newest first",
      async (query) => {
        const res = await get(query);
        expect(res.status).toBe(200);
        expect(summary(res.body)).toEqual([
          ["D", true, ["Work"]],
          ["A", true, ["work"]],
        ]);
      },
    );

    it("AC12: each result keeps all its tags, not just the matching one", async () => {
      await add("E", ["home", "WORK", "news"], true);
      const res = await get("?favorite=true&tag=work");
      expect(summary(res.body)).toEqual([
        ["E", true, ["home", "WORK", "news"]],
        ["D", true, ["Work"]],
        ["A", true, ["work"]],
      ]);
    });

    it("AC13: favorites with an unknown tag gives 200 []", async () => {
      const res = await get("?favorite=true&tag=nope");
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it("AC14: tag without favorite returns every match with its favorite state", async () => {
      const res = await get("?tag=work");
      expect(res.status).toBe(200);
      expect(res.body.map((b: Item) => [b.title, b.favorite])).toEqual([
        ["D", true],
        ["B", false],
        ["A", true],
      ]);
    });

    it("an empty favorite with a tag applies only the tag filter", async () => {
      expect(titles((await get("?favorite=&tag=work")).body)).toEqual(["D", "B", "A"]);
    });

    it("a blank tag with favorite=true applies only the favorite filter", async () => {
      expect(titles((await get("?favorite=true&tag=%20")).body)).toEqual(["D", "C", "A"]);
    });

    it.each(["?favorite=", "?favorite"])("%s (empty) returns the full list", async (query) => {
      const res = await get(query);
      expect(res.status).toBe(200);
      expect(titles(res.body)).toEqual(["D", "C", "B", "A"]);
    });

    it("ignores unrelated query keys next to favorite=true", async () => {
      const res = await get("?favorite=true&foo=bar");
      expect(res.status).toBe(200);
      expect(titles(res.body)).toEqual(["D", "C", "A"]);
    });
  });

  it("AC15: a deleted favorite leaves the list and saving its url again is a new non-favorite", async () => {
    const a = await add("A", ["work"], true);
    await add("B", [], true);

    expect((await request(app).delete(`/bookmarks/${a.id}`)).status).toBe(204);
    const favorites = await get("?favorite=true");
    expect(favorites.status).toBe(200);
    expect(titles(favorites.body)).toEqual(["B"]);

    const again = await create({ url: "https://a.com", title: "A" });
    expect(again.status).toBe(201);
    expect(again.body.favorite).toBe(false);
    expect(again.body.id).not.toBe(a.id);
    expect(titles((await get("?favorite=true")).body)).toEqual(["B"]);
  });

  it.each([
    "?favorite=false",
    "?favorite=1",
    "?favorite=TRUE",
    "?favorite=%20true",
    "?favorite=true%20",
    "?favorite=true&favorite=true",
    "?favorite=true&favorite=",
    "?favorite[x]=true",
    "?favorite[]=true",
  ])("returns 400 with fields.favorite for %s", async (query) => {
    await add("A", [], true);
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { message: "Validation failed", fields: { favorite: "Use favorite=true to show only favorites" } },
    });
  });

  it("reports a bad favorite and a bad tag together", async () => {
    const res = await get("?favorite=false&tag=a&tag=b");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: {
        message: "Validation failed",
        fields: { favorite: "Use favorite=true to show only favorites", tag: "Filter by one tag at a time" },
      },
    });
  });

  it("a bad favorite is 400 even when the tag is valid", async () => {
    const res = await get("?favorite=yes&tag=work");
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual({ favorite: "Use favorite=true to show only favorites" });
  });

  it("binds the tag as a parameter, so SQL in it matches nothing", async () => {
    await add("A", ["work"], true);
    const res = await get(`?favorite=true&tag=${encodeURIComponent("work' OR 1=1 --")}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});
