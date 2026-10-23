import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

describe("GET /health", () => {
  it("returns ok when the database is reachable", async () => {
    const res = await request(createApp(openDb(":memory:"))).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", db: "ok" });
  });

  it("returns 503 when the database is closed", async () => {
    const db = openDb(":memory:");
    db.close();
    const res = await request(createApp(db)).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("error");
  });
});
