// Writes a SQLite file shaped like the database from before the tags feature: only the original
// `bookmarks` table (no bookmark_tags, no favorite column), with two bookmarks. Used for AC21.
// Kept as SQL rather than a committed .db file so the fixture is reviewable (and *.db is gitignored).
// Usage: node tests/e2e/fixtures/make-pre-tags-db.mjs <path>
import { rmSync } from "node:fs";
import Database from "better-sqlite3";

const file = process.argv[2];
if (!file) throw new Error("usage: make-pre-tags-db.mjs <path>");
rmSync(file, { force: true });

const db = new Database(file);
db.exec(`
  CREATE TABLE bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  INSERT INTO bookmarks (url, title, created_at) VALUES
    ('https://old-a.example/', 'Old A', '2026-01-01T00:00:00.000Z'),
    ('https://old-b.example/', 'Old B', '2026-01-02T00:00:00.000Z');
`);
db.close();
