import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import request from "supertest";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bookmarks-db-"));
  file = join(dir, "bookmarks.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// A database file as it looked before the tags feature: only the bookmarks table.
function writePreTagsDb() {
  const old = new Database(file);
  old.exec(`
    CREATE TABLE bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  const insert = old.prepare("INSERT INTO bookmarks (url, title, created_at) VALUES (?, ?, ?)");
  insert.run("https://a.example", "A", "2026-01-01T00:00:00.000Z");
  insert.run("https://b.example", "B", "2026-01-02T00:00:00.000Z");
  old.close();
}

// A database file as it looked before the favorites feature (v0.3.0): bookmarks without
// a favorite column, plus bookmark_tags and its indexes, as v0.3.0 openDb created them.
function writePreFavoritesDb() {
  const old = new Database(file);
  old.exec(`
    CREATE TABLE bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE bookmark_tags (
      bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (bookmark_id, position)
    );
    CREATE UNIQUE INDEX bookmark_tags_bookmark_tag
      ON bookmark_tags (bookmark_id, tag COLLATE NOCASE);
    CREATE INDEX bookmark_tags_tag
      ON bookmark_tags (tag COLLATE NOCASE);
  `);
  const insert = old.prepare("INSERT INTO bookmarks (url, title, created_at) VALUES (?, ?, ?)");
  const { lastInsertRowid: a } = insert.run("https://a.example", "A", "2026-01-01T00:00:00.000Z");
  insert.run("https://b.example", "B", "2026-01-02T00:00:00.000Z");
  const insertTag = old.prepare("INSERT INTO bookmark_tags (bookmark_id, position, tag) VALUES (?, ?, ?)");
  insertTag.run(a, 0, "work");
  insertTag.run(a, 1, "reading");
  old.close();
}

// A database file as it looked before the search feature (v0.4.0), in an equivalent v0.4.0
// schema written with raw SQL (not openDb), with bookmarks, tags in position order and one
// favorite. Real v0.4.0 files got `favorite` via ALTER TABLE ADD COLUMN rather than in
// CREATE TABLE; the resulting columns are the same.
function writePreSearchDb() {
  const old = new Database(file);
  old.exec(`
    CREATE TABLE bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      favorite INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE bookmark_tags (
      bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (bookmark_id, position)
    );
    CREATE UNIQUE INDEX bookmark_tags_bookmark_tag
      ON bookmark_tags (bookmark_id, tag COLLATE NOCASE);
    CREATE INDEX bookmark_tags_tag
      ON bookmark_tags (tag COLLATE NOCASE);
  `);
  const insert = old.prepare("INSERT INTO bookmarks (url, title, created_at, favorite) VALUES (?, ?, ?, ?)");
  const { lastInsertRowid: a } = insert.run("https://a.example/notes", "Old notes on testing", "2026-01-01T00:00:00.000Z", 0);
  const { lastInsertRowid: b } = insert.run("https://b.example/recipes", "Pasta recipes", "2026-01-02T00:00:00.000Z", 0);
  const { lastInsertRowid: c } = insert.run("https://c.example/list", "Testing reading list", "2026-01-03T00:00:00.000Z", 1);
  const insertTag = old.prepare("INSERT INTO bookmark_tags (bookmark_id, position, tag) VALUES (?, ?, ?)");
  insertTag.run(a, 0, "work");
  insertTag.run(a, 1, "Reading");
  insertTag.run(b, 0, "home");
  insertTag.run(c, 0, "later");
  insertTag.run(c, 1, "work");
  old.close();
}

// Tables, columns and indexes, for comparing a schema before and after openDb.
function schemaOf(db: Database.Database) {
  return {
    objects: db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").all(),
    columns: db
      .prepare(
        "SELECT m.name AS tbl, p.* FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' ORDER BY m.name, p.cid",
      )
      .all(),
  };
}

type ColumnInfo = { name: string; type: string; notnull: number; dflt_value: string | null };

function favoriteColumn(db: Database.Database) {
  return (db.prepare("SELECT * FROM pragma_table_info('bookmarks')").all() as ColumnInfo[])
    .filter((c) => c.name === "favorite")
    .map(({ name, type, notnull, dflt_value }) => ({ name, type, notnull, dflt_value }));
}

const FAVORITE_COLUMN = [{ name: "favorite", type: "INTEGER", notnull: 1, dflt_value: "0" }];

describe("openDb on a pre-tags database file (AC21)", () => {
  it("starts up and keeps existing bookmarks intact", async () => {
    writePreTagsDb();
    const db = openDb(file);
    const app = createApp(db);

    expect(db.prepare("SELECT url, title FROM bookmarks ORDER BY id").all()).toEqual([
      { url: "https://a.example", title: "A" },
      { url: "https://b.example", title: "B" },
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bookmark_tags").get()).toEqual({ n: 0 });
    expect(favoriteColumn(db)).toEqual(FAVORITE_COLUMN);
    expect(db.prepare("SELECT favorite FROM bookmarks ORDER BY id").all()).toEqual([
      { favorite: 0 },
      { favorite: 0 },
    ]);

    const res = await request(app).get("/bookmarks");
    expect(res.status).toBe(200);
    expect(res.body.map((b: { title: string }) => b.title)).toEqual(["B", "A"]);
    expect(res.body.map((b: { tags: string[] }) => b.tags)).toEqual([[], []]);
    for (const b of res.body) expect(b.favorite).toBe(false);
    db.close();
  });

  it("can be opened repeatedly", () => {
    writePreTagsDb();
    openDb(file).close();
    openDb(file).close();
    const db = openDb(file);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bookmarks").get()).toEqual({ n: 2 });
    expect(favoriteColumn(db)).toEqual(FAVORITE_COLUMN);
    db.close();
  });
});

describe("openDb on a pre-favorites database file (AC2)", () => {
  it("starts up, keeps bookmarks and tags intact, and marks every bookmark not a favorite", async () => {
    writePreFavoritesDb();
    let db!: Database.Database;
    expect(() => {
      db = openDb(file);
    }).not.toThrow();

    expect(favoriteColumn(db)).toEqual(FAVORITE_COLUMN);
    expect(db.prepare("SELECT url, title, created_at, favorite FROM bookmarks ORDER BY id").all()).toEqual([
      { url: "https://a.example", title: "A", created_at: "2026-01-01T00:00:00.000Z", favorite: 0 },
      { url: "https://b.example", title: "B", created_at: "2026-01-02T00:00:00.000Z", favorite: 0 },
    ]);
    expect(
      db.prepare("SELECT b.title, t.position, t.tag FROM bookmark_tags t JOIN bookmarks b ON b.id = t.bookmark_id ORDER BY b.id, t.position").all(),
    ).toEqual([
      { title: "A", position: 0, tag: "work" },
      { title: "A", position: 1, tag: "reading" },
    ]);

    // The API serves the old rows with their tags unchanged, each as not a favorite.
    const res = await request(createApp(db)).get("/bookmarks");
    expect(res.status).toBe(200);
    expect(res.body.map((b: { title: string; tags: string[] }) => [b.title, b.tags])).toEqual([
      ["B", []],
      ["A", ["work", "reading"]],
    ]);
    for (const b of res.body) expect(b.favorite).toBe(false);
    db.close();
  });

  it("can be opened two and three times without a duplicate column error", () => {
    writePreFavoritesDb();
    expect(() => openDb(file).close()).not.toThrow();
    expect(() => openDb(file).close()).not.toThrow();
    const db = openDb(file);
    expect(favoriteColumn(db)).toEqual(FAVORITE_COLUMN);
    expect(db.prepare("SELECT title, favorite FROM bookmarks ORDER BY id").all()).toEqual([
      { title: "A", favorite: 0 },
      { title: "B", favorite: 0 },
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bookmark_tags").get()).toEqual({ n: 2 });
    db.close();
  });

  it("keeps a favorite set between opens", () => {
    writePreFavoritesDb();
    const first = openDb(file);
    first.prepare("UPDATE bookmarks SET favorite = 1 WHERE title = 'A'").run();
    first.close();
    const db = openDb(file);
    expect(db.prepare("SELECT title, favorite FROM bookmarks ORDER BY id").all()).toEqual([
      { title: "A", favorite: 1 },
      { title: "B", favorite: 0 },
    ]);
    db.close();
  });
});

describe("openDb on a pre-search database file (AC22)", () => {
  type Listed = { title: string; tags: string[]; favorite: unknown; createdAt: string };
  const summary = (body: Listed[]) => body.map((b) => [b.title, b.tags, b.favorite, b.createdAt]);

  it("starts up without a schema change and searches the existing bookmarks", async () => {
    writePreSearchDb();
    const before = new Database(file, { readonly: true });
    const schemaBefore = schemaOf(before);
    before.close();

    let db!: Database.Database;
    expect(() => {
      db = openDb(file);
    }).not.toThrow();
    expect(schemaOf(db)).toEqual(schemaBefore);
    const app = createApp(db);

    // A word from existing titles: matching old bookmarks, newest first, all tags, strict booleans.
    const word = await request(app).get(`/bookmarks?search=${encodeURIComponent("testing")}`);
    expect(word.status).toBe(200);
    expect(summary(word.body)).toEqual([
      ["Testing reading list", ["later", "work"], true, "2026-01-03T00:00:00.000Z"],
      ["Old notes on testing", ["work", "Reading"], false, "2026-01-01T00:00:00.000Z"],
    ]);
    for (const b of word.body) expect(typeof b.favorite).toBe("boolean");

    // A tag substring (`read` in the tag `Reading`) and a title substring both match.
    const tag = await request(app).get(`/bookmarks?search=${encodeURIComponent("read")}`);
    expect(tag.status).toBe(200);
    expect(summary(tag.body)).toEqual([
      ["Testing reading list", ["later", "work"], true, "2026-01-03T00:00:00.000Z"],
      ["Old notes on testing", ["work", "Reading"], false, "2026-01-01T00:00:00.000Z"],
    ]);

    // Combined with favorite=true: only the favorite.
    const fav = await request(app).get(`/bookmarks?search=${encodeURIComponent("testing")}&favorite=true`);
    expect(fav.status).toBe(200);
    expect(summary(fav.body)).toEqual([["Testing reading list", ["later", "work"], true, "2026-01-03T00:00:00.000Z"]]);

    // Without a search the old list is unchanged.
    const all = await request(app).get("/bookmarks");
    expect(all.body.map((b: Listed) => b.title)).toEqual(["Testing reading list", "Pasta recipes", "Old notes on testing"]);

    expect(schemaOf(db)).toEqual(schemaBefore);
    db.close();
  });
});

describe("favorite column", () => {
  it("exists on a fresh database file and new rows default to not a favorite", () => {
    const db = openDb(file);
    expect(favoriteColumn(db)).toEqual(FAVORITE_COLUMN);
    db.prepare("INSERT INTO bookmarks (url, title, created_at) VALUES ('https://x', 'X', '2026-01-01T00:00:00.000Z')").run();
    expect(db.prepare("SELECT favorite FROM bookmarks").get()).toEqual({ favorite: 0 });
    db.close();
    const again = openDb(file);
    expect(favoriteColumn(again)).toEqual(FAVORITE_COLUMN);
    again.close();
  });

  it("exists on an in-memory database", () => {
    const db = openDb(":memory:");
    expect(favoriteColumn(db)).toEqual(FAVORITE_COLUMN);
    db.close();
  });

  it("goes away with the bookmark when it is deleted, leaving other favorites alone", () => {
    const db = openDb(file);
    const insert = db.prepare(
      "INSERT INTO bookmarks (url, title, created_at, favorite) VALUES (?, ?, '2026-01-01T00:00:00.000Z', 1)",
    );
    const { lastInsertRowid: dropId } = insert.run("https://x", "X");
    const { lastInsertRowid: keepId } = insert.run("https://y", "Y");
    db.prepare("DELETE FROM bookmarks WHERE id = ?").run(dropId);
    expect(db.prepare("SELECT id, favorite FROM bookmarks").all()).toEqual([{ id: keepId, favorite: 1 }]);
    db.close();
  });
});

describe("bookmark_tags", () => {
  it("removes a bookmark's tags when the bookmark is deleted", () => {
    const db = openDb(file);
    const { lastInsertRowid: id } = db
      .prepare("INSERT INTO bookmarks (url, title, created_at) VALUES ('https://x', 'X', '2026-01-01T00:00:00.000Z')")
      .run();
    db.prepare("INSERT INTO bookmark_tags (bookmark_id, position, tag) VALUES (?, 0, 'work')").run(id);

    db.prepare("DELETE FROM bookmarks WHERE id = ?").run(id);

    expect(db.prepare("SELECT COUNT(*) AS n FROM bookmark_tags").get()).toEqual({ n: 0 });
    db.close();
  });

  it("rejects the same tag twice on one bookmark, ignoring case", () => {
    const db = openDb(file);
    const { lastInsertRowid: id } = db
      .prepare("INSERT INTO bookmarks (url, title, created_at) VALUES ('https://x', 'X', '2026-01-01T00:00:00.000Z')")
      .run();
    const insert = db.prepare("INSERT INTO bookmark_tags (bookmark_id, position, tag) VALUES (?, ?, ?)");
    insert.run(id, 0, "Work");
    expect(() => insert.run(id, 1, "work")).toThrow(/UNIQUE/);
    db.close();
  });
});
