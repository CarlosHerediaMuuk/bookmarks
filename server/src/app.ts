import express from "express";
import type { Database } from "better-sqlite3";

export function createApp(db: Database) {
  const app = express();

  app.get("/health", (_req, res) => {
    try {
      db.prepare("SELECT 1").get();
      res.json({ status: "ok", db: "ok" });
    } catch {
      res.status(503).json({ status: "error", db: "unreachable" });
    }
  });

  return app;
}
