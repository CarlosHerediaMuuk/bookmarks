// Writes a SQLite file shaped like the database from after the favorites feature but before search
// (contracts v0.4.0): `bookmarks` WITH the `favorite` column and `bookmark_tags` with its primary key
// and both indexes. Three bookmarks with fixed created_at, one with two tags (`work`, `Reading`) and
// one favorite. Used for search AC22 (D27). Kept as SQL rather than a committed .db file so it is
// reviewable (and *.db is gitignored).
// Usage: node tests/e2e/fixtures/make-pre-search-db.mjs <path>
import { rmSync } from "node:fs";
import Database from "better-sqlite3";

const file = process.argv[2];
if (!file) throw new Error("usage: make-pre-search-db.mjs <path>");
rmSync(file, { force: true });

const db = new Database(file);
db.exec(`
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
  CREATE UNIQUE INDEX bookmark_tags_bookmark_tag ON bookmark_tags (bookmark_id, tag COLLATE NOCASE);
  CREATE INDEX bookmark_tags_tag ON bookmark_tags (tag COLLATE NOCASE);
  INSERT INTO bookmarks (url, title, created_at, favorite) VALUES
    ('https://pre-search-a.example/notes', 'Old notes on testing', '2026-01-01T00:00:00.000Z', 0),
    ('https://pre-search-b.example/pasta', 'Pasta recipes', '2026-01-02T00:00:00.000Z', 0),
    ('https://pre-search-c.example/list', 'Testing reading list', '2026-01-03T00:00:00.000Z', 1);
  INSERT INTO bookmark_tags (bookmark_id, position, tag) VALUES
    (1, 0, 'work'),
    (1, 1, 'Reading'),
    (2, 0, 'home'),
    (3, 0, 'later');
`);
db.close();
