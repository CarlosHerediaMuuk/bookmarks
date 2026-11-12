# 006-e2e-bookmark-tags
Owner: frontend-dev
Inputs: specs/bookmark-tags.md, contracts/openapi.yaml v0.3.0 (GET/POST /bookmarks, DELETE /bookmarks/{id}), CLAUDE.md (Playwright in /tests/e2e)
Depends on: 001, 002, 003, 004, 005
Covers: AC21, AC23, AC24, AC26, AC29, AC34, AC35, AC38, AC39, AC40, AC41, AC42, AC43 (end to end against the real server and SQLite)
Do: Playwright is not set up in the repo yet. Set it up first:
  - Add `@playwright/test` as a root devDependency, `tests/e2e/playwright.config.ts`, and a root script `test:e2e` (keep it out of `npm test` unless the team decides otherwise). Use `webServer` to start the server with `DB_PATH` pointing to a fresh temp file per run, plus the Vite dev server (it proxies /bookmarks to :3001). Run tests serially or reset state between tests (e.g. delete all bookmarks through the API in `beforeEach`), because there is one shared list.
  - Specs in tests/e2e/bookmark-tags.spec.ts:
    - Create with `work, reading` and with `work,, reading ,`: the tags shown are exactly `work` and `reading`, and the inputs are cleared (AC23, AC24).
    - Create with a 31-character tag: the error shows under Tags, with `aria-invalid` set and the values kept (AC26).
    - The A/B/C fixture (created through the UI or API): click `work`, see C then A, "Tag: work", count 2. Click `home` to switch. "Clear filter" shows all 3 (AC29, AC34, AC35, AC38, AC39).
    - While filtered, create `Work, news`: it stays filtered with the new bookmark on top. Create `home`: the filter clears and the full list is shown (AC41, AC42).
    - Delete the last match while filtered: "No bookmarks tagged “work”." is shown and the filter stays (AC40).
    - Reload while filtered: the full list is shown (AC43).
    - Pre-feature database: start the server against a copy of a fixture DB file with only the old `bookmarks` table, and see the old bookmarks listed without tags (AC21). This needs a separate server instance or project. If that is awkward in Playwright, keep AC21 covered by the server test from 001 and note it in the spec file.
  - Use role/label queries (e.g. `getByRole('button', { name: 'Filter by tag work' })`), not CSS classes.
Done when: `npm run test:e2e` passes locally (paste the output), and `npm test` still passes; listed ACs covered by E2E tests
Out of scope: CI wiring; visual or screenshot tests; re-testing every API validation case (covered by 002 and 003 server tests).
If blocked: write to tasks/blocked.md and stop
