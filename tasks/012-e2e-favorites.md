# 012-e2e-favorites
Owner: tester
Inputs: specs/favorites.md (all ACs), contracts/openapi.yaml v0.4.0 (GET/POST /bookmarks with `tag` and `favorite`, PATCH and DELETE /bookmarks/{id}), the Playwright setup from 006 (tests/e2e/playwright.config.ts, root script `test:e2e`)
Depends on: 006 (Playwright setup), 007, 008, 009, 010, 011 merged into the integration branch
Covers: AC1 to AC42 (end to end against the real server and SQLite; API ACs through Playwright's `request` fixture)
Do: Only write under /tests.
  - Precondition: Playwright must already be set up by 006. Setting it up needs changes outside /tests (root package.json), so if `npm run test:e2e` or tests/e2e/playwright.config.ts does not exist yet, write that to tasks/blocked.md and stop.
  - State reset (one shared list): reuse 006's per-test reset if it has one. 006 may only run serially against one fresh DB, with no per-test reset; in that case add one under tests/e2e (e.g. a `beforeEach` in a shared helper that lists `GET /bookmarks` and deletes every bookmark via `DELETE /bookmarks/{id}` through the `request` fixture), and use it in both spec files.
  - API tests go under tests/e2e, not tests/integration: tests/e2e/favorites-api.spec.ts, using Playwright's `request` fixture against the server. They need the Playwright runner set up by 006; nothing runs specs placed in tests/integration, and adding a runner would mean changes outside /tests. For this task this overrides the general guidance in .claude/agents/tester.md that API-level tests go in /tests/integration. Cover AC1, AC3 to AC15. Name each test with its AC id. Assert `favorite` with strict booleans, exact orders, status codes, and the `ValidationError` shape (`fields.id` for AC8; non-empty `fields.favorite` for each AC9 body, including no body). Do not repeat every validation edge case already covered by the server tests in 008 and 009.
  - UI tests in tests/e2e/favorites.spec.ts with role/label queries (`getByRole('button', { name: 'Favorite <title>' })`, `getByRole('button', { name: 'Favorites only' })`, `getByRole('button', { name: 'Clear filter' })`), not CSS classes. Seed fixtures through the API (POST then PATCH) where the AC starts from existing data.
    - Star: AC16 (name, `aria-pressed`, `title`), AC17 and AC18 (count the PATCH requests with `page.on('request')`; position and count unchanged), AC22 (mark, reload, still pressed), AC38, AC39.
    - Timing and failures with `page.route`: AC19 (hold the PATCH: clicked star disabled, others enabled), AC20 (fulfill 500 and `route.abort()`), AC23 and AC28 (hold the GET), AC24 and AC29 (fail the GET). AC21: delete the bookmark through the API, then click its star in the page for a real 404.
    - View: AC25, AC26, AC27, AC30, AC31, AC32, AC33 (turn the view on, reload, full list and unpressed).
    - With tags: AC34, AC35, AC36, AC37, and create-while-filtered AC40, AC41, AC42.
    - AC2 needs a server started on a pre-favorites database file (bookmarks + bookmark_tags, no favorite column). If a separate server instance is awkward in Playwright, keep AC2 covered by the server tests from 007 and 008 and say so in a comment in the spec file.
  - If a test fails because the app is wrong, do not fix the app: report the failing AC, the test, and the error.
Done when: `npm run test:e2e` passes locally (paste the output), or its failures are reported as instructed above (failing AC, test, error) and written to tasks/blocked.md; `npm test` still passes (paste it); every AC has at least one test named with its id (or the AC2 note above)
Out of scope: changes outside /tests; CI wiring; visual or screenshot tests; setting up Playwright (006).
If blocked: write to tasks/blocked.md and stop
