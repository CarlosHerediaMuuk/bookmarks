// E2E tests for the bookmarks app. Run with `npm run test:e2e`.
// First time on a machine (or after a Playwright upgrade), install the browser: `npm run e2e:install`.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// One fresh temp directory per run, holding the DB files. Private env var, set only here: worker
// processes reload this config but inherit the runner's env, so they reuse the directory.
const RUN_DIR_ENV = "BOOKMARKS_E2E_INTERNAL_RUN_DIR";
const RUN_DIR_PREFIX = "bookmarks-e2e-";
let runDir = process.env[RUN_DIR_ENV];
if (!runDir) {
  const created = mkdtempSync(join(tmpdir(), RUN_DIR_PREFIX));
  runDir = process.env[RUN_DIR_ENV] = created;
  // Only the process that created the directory removes it, on exit. Unlike globalTeardown, this
  // also runs when a webServer fails to start (e.g. a port is already in use).
  process.on("exit", () => {
    if (basename(created).startsWith(RUN_DIR_PREFIX)) rmSync(created, { recursive: true, force: true });
  });
}
const repoRoot = resolve(__dirname, "../..");

const WEB_URL = "http://localhost:5173";
// The Vite proxy targets :3001 (web/vite.config.ts), so the main server must use that port.
// Keep these in sync with helpers.ts.
const API_URL = "http://localhost:3001";
// A second server started on a copy of a pre-tags database (AC21).
const LEGACY_API_URL = "http://localhost:3002";

export default defineConfig({
  testDir: ".",
  // One shared bookmark list per server, so tests run one at a time and reset it in beforeEach.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Paths are absolute so they don't depend on this file's folder. failure-reporter reads
  // reports/results/*.json and test-results/ from the repo root; both are gitignored.
  // The HTML report never opens itself: on a failed local run it would serve and block.
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: join(repoRoot, "playwright-report") }],
    ["json", { outputFile: join(repoRoot, "reports/results/playwright.json") }],
  ],
  retries: 0,
  // Traces and screenshots of failed tests; gitignored, kept after the run.
  outputDir: join(repoRoot, "test-results"),
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "server",
      command: "npx tsx src/index.ts",
      cwd: join(repoRoot, "server"),
      env: { PORT: "3001", DB_PATH: join(runDir, "e2e.db") },
      url: `${API_URL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      name: "legacy-server",
      command: `node tests/e2e/fixtures/make-pre-tags-db.mjs "${join(runDir, "pre-tags.db")}" && npx tsx server/src/index.ts`,
      cwd: repoRoot,
      env: { PORT: "3002", DB_PATH: join(runDir, "pre-tags.db") },
      url: `${LEGACY_API_URL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      name: "web",
      command: "npx vite --port 5173 --strictPort",
      cwd: join(repoRoot, "web"),
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
