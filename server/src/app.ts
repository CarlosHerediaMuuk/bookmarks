import express, { type ErrorRequestHandler } from "express";
import type { Database } from "better-sqlite3";
import { bookmarksRouter, validationError } from "./bookmarks.js";

function isJsonPrimitive(body: unknown): boolean {
  if (typeof body !== "string") return false;
  const text = body.trim();
  if (text.startsWith("{") || text.startsWith("[")) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function createApp(db: Database) {
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    try {
      db.prepare("SELECT 1").get();
      res.json({ status: "ok", db: "ok" });
    } catch {
      res.status(503).json({ status: "error", db: "unreachable" });
    }
  });

  app.use("/bookmarks", bookmarksRouter(db));

  // Malformed JSON bodies get the contract's 400 shape instead of Express's HTML page.
  // express.json() is strict, so it also rejects valid JSON whose top level is not an object
  // or array (null, "x", 1, true) before any route runs; those get the "not an object" message.
  const handleBadJson: ErrorRequestHandler = (err, _req, res, next) => {
    if (err?.type === "entity.parse.failed") {
      const message = isJsonPrimitive(err.body) ? "Request body must be a JSON object" : "Request body must be valid JSON";
      res.status(400).json(validationError({}, message));
      return;
    }
    next(err);
  };
  app.use(handleBadJson);

  return app;
}
