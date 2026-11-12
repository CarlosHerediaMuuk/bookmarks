# 001-db-tag-storage
Owner: backend-dev
Inputs: specs/bookmark-tags.md, contracts/openapi.yaml v0.3.0 (Bookmark.tags), server/src/db.ts
Depends on: nothing (start here)
Covers: AC21
Do: Add tag storage to the SQLite schema in server/src/db.ts so that both new and pre-existing database files work.
  - Suggested shape (adjust if you have a better one, but keep the guarantees below): a `bookmark_tags` table with `bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE`, `position INTEGER NOT NULL` (preserves entered order, D16), `tag TEXT NOT NULL`; primary key `(bookmark_id, position)`; a unique index on `(bookmark_id, tag COLLATE NOCASE)`; an index on `tag COLLATE NOCASE` for filtering. `COLLATE NOCASE` is ASCII-only, which matches D18.
  - The migration must be idempotent and run on every `openDb()` call (e.g. `CREATE TABLE/INDEX IF NOT EXISTS`). Do not drop, rewrite, or alter the existing `bookmarks` table or its rows.
  - If you rely on `ON DELETE CASCADE`, enable `PRAGMA foreign_keys = ON` in `openDb()` (SQLite has it off by default). Otherwise task 003 must delete tags explicitly.
  - Add a test that creates a database file (in a temp dir) with only the old `bookmarks` table and some rows, then calls `openDb(thatFile)` and `createApp(...)`: startup does not throw, and once task 002 lands `GET /bookmarks` returns the old rows with `tags: []`. Until 002 lands, assert the old rows are intact and the new table exists and is empty. Also assert that opening the same file twice works (idempotent).
Done when: `npm run test:server` passes; AC21 covered by a test using a real on-disk pre-feature database file (not `:memory:`).
Out of scope: API changes (002, 003); backfilling tags for old bookmarks (they have none); a migrations framework or schema-version table.
If blocked: write to tasks/blocked.md and stop
