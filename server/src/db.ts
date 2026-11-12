import Database from "better-sqlite3";

export function openDb(filename = process.env.DB_PATH ?? "data.db") {
  const db = new Database(filename);
  // Off by default in SQLite; needed for bookmark_tags' ON DELETE CASCADE.
  db.pragma("foreign_keys = ON");
  // These statements are all IF NOT EXISTS, so they also add bookmark_tags to pre-tags
  // database files in place. They cannot add columns to an existing table; the favorite
  // column is added separately below.
  db.exec(`
    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookmark_tags (
      bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (bookmark_id, position)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS bookmark_tags_bookmark_tag
      ON bookmark_tags (bookmark_id, tag COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS bookmark_tags_tag
      ON bookmark_tags (tag COLLATE NOCASE);
  `);
  // Add bookmarks.favorite to fresh, pre-tags and pre-favorites files alike (one code path;
  // the column is deliberately not in CREATE TABLE). DEFAULT 0 makes existing rows "not a
  // favorite" without a backfill, and SQLite requires a default for ADD COLUMN ... NOT NULL.
  // The check and the ALTER run in one immediate transaction so two processes opening the
  // same file at once cannot both see the column missing and both add it: the second waits
  // for the write lock, then sees the column.
  db.transaction(() => {
    const hasFavorite = db
      .prepare("SELECT 1 FROM pragma_table_info('bookmarks') WHERE name = 'favorite'")
      .get();
    if (!hasFavorite) db.exec("ALTER TABLE bookmarks ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0");
  }).immediate();
  return db;
}
