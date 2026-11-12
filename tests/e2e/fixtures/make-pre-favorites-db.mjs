// Writes a SQLite file shaped like the database from after the tags feature but before favorites:
// `bookmarks` (no favorite column) and `bookmark_tags`, with two bookmarks, one of them tagged.
// Used for favorites AC2. Kept as SQL rather than a committed .db file so it is reviewable.
// Usage: node tests/e2e/fixtures/make-pre-favorites-db.mjs <path>
import { rmSync } from "node:fs";
import Database from "better-sqlite3";

const file = process.argv[2];
if (!file) throw new Error("usage: make-pre-favorites-db.mjs <path>");
rmSync(file, { force: true });

const db = new Database(file);
db.exec(`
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
  CREATE UNIQUE INDEX bookmark_tags_bookmark_tag ON bookmark_tags (bookmark_id, tag COLLATE NOCASE);
  CREATE INDEX bookmark_tags_tag ON bookmark_tags (tag COLLATE NOCASE);
  INSERT INTO bookmarks (url, title, created_at) VALUES
    ('https://pre-fav-a.example/', 'Pre A', '2026-01-01T00:00:00.000Z'),
    ('https://pre-fav-b.example/', 'Pre B', '2026-01-02T00:00:00.000Z');
  INSERT INTO bookmark_tags (bookmark_id, position, tag) VALUES
    (1, 0, 'work'),
    (1, 1, 'Reading');
`);
db.close();
