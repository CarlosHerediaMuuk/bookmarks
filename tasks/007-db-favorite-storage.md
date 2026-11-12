# 007-db-favorite-storage
Owner: backend-dev
Inputs: specs/favorites.md (Scope, Edge cases, AC2), contracts/openapi.yaml v0.4.0 (Bookmark.favorite), server/src/db.ts, server/src/db.test.ts
Depends on: nothing (start here)
Covers: AC2 (storage and migration; the GET assertion is finished in 008)
Do: Add favorite storage to the SQLite schema in server/src/db.ts so that new database files, pre-favorites files (bookmarks + bookmark_tags) and pre-tags files (bookmarks only) all work.
  - Watch out: `CREATE TABLE IF NOT EXISTS` does nothing on an existing `bookmarks` table, so adding a column to the CREATE statement alone would leave old files without it and every query would fail with "no such column". The migration has to check for the column and add it.
  - Suggested shape: a column `favorite INTEGER NOT NULL DEFAULT 0` on `bookmarks`, added by a guarded `ALTER TABLE` that runs on every `openDb()` call after the existing `CREATE ... IF NOT EXISTS` block, e.g. `if (!db.prepare("SELECT 1 FROM pragma_table_info('bookmarks') WHERE name = 'favorite'").get()) db.exec("ALTER TABLE bookmarks ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0")`. Use this same path for fresh files too (do not also put the column in `CREATE TABLE`), so there is one code path. `DEFAULT 0` makes every existing row "not a favorite" without a backfill. SQLite allows `ADD COLUMN ... NOT NULL` only with a non-null default, so keep the default.
  - Run the `pragma_table_info` check and the `ALTER TABLE` together in one immediate transaction, e.g. `db.transaction(() => { if (!hasColumn) db.exec("ALTER TABLE ...") }).immediate()`, so two processes opening the same file at once cannot both see the column missing and both try to add it (the second waits for the write lock, then sees the column). Add a short comment saying why.
  - An acceptable alternative is a separate `bookmark_favorites (bookmark_id INTEGER PRIMARY KEY REFERENCES bookmarks(id) ON DELETE CASCADE)` table created with `IF NOT EXISTS`, which fits the existing pattern. If you choose it, say so in the PR, because 008 and 009 assume the column (adjust their queries accordingly). Either way: deleting a bookmark must remove its favorite state (automatic with the column; via the FK cascade with the table; `foreign_keys = ON` is already set).
  - Do not drop, rewrite, or copy the `bookmarks` or `bookmark_tags` tables or their rows. No schema-version table or migrations framework.
  - Update the comment above the `db.exec` in openDb so it no longer claims every statement is IF NOT EXISTS.
  - Tests in server/src/db.test.ts using real on-disk files in a temp dir (not `:memory:`):
    - Pre-favorites file: create `bookmarks` (without `favorite`) and `bookmark_tags` exactly as v0.3.0 openDb does, insert two bookmarks, one with tags `["work", "reading"]`. `openDb(file)` does not throw, the rows and tags are intact, and the column (or table) exists with every existing bookmark not a favorite.
    - Opening the same file twice (and three times) works: the guard is idempotent and does not throw "duplicate column name".
    - Keep the existing pre-tags test passing (a file with only `bookmarks` now gets both tags and favorites storage).
    - A fresh file and `:memory:` get the column too.
Done when: `npm run test:server` passes (paste the output); AC2 storage covered by a test on a real pre-favorites file.
Out of scope: API changes (008, 009), including `toBookmark` in server/src/bookmarks.ts: `Bookmark.favorite` is required in contracts/types.ts v0.4.0, so `tsc` on the server reports a missing `favorite` in `toBookmark` until 008. That compile error is expected; do not touch `toBookmark` here (008 fixes it). Vitest still runs the tests. Any index on favorite (not needed at this size); backfilling favorites (old bookmarks are not favorites).
If blocked: write to tasks/blocked.md and stop
