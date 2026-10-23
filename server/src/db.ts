import Database from "better-sqlite3";

export function openDb(filename = process.env.DB_PATH ?? "data.db") {
  return new Database(filename);
}
