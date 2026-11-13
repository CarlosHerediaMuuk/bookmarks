# 013-server-search-query-validation
Owner: backend-dev
Inputs: specs/search.md (Scope "Matching rules", Edge cases, AC1, AC9, AC19 to AC21, D1, D5, D20), contracts/openapi.yaml v0.5.0 (GET /bookmarks `search` query parameter and its 400), contracts/types.ts (ListBookmarksQuery.search, SEARCH_MAX_LENGTH), server/src/bookmarks.ts, server/src/bookmarks.test.ts
Depends on: contract only (start here). 014 builds on this in the same file.
Covers: AC1, AC9, AC19, AC20, AC21 (validation and normalization; the matching itself is 014)
Do: In server/src/bookmarks.ts, extend `listQuerySchema` with `search` and hand the handler a ready-to-use list of terms. No SQL change in this task: the handler receives `terms` and ignores them until 014 (a request with a valid search still returns the full list here; 014 makes it filter).
  - Parsing: `search` must be a single plain string. Express parses `?search=a&search=b` as an array and `?search[x]=a` as an object; both are 400 with a non-empty `fields.search` (e.g. "Search for one text at a time"), the same pattern as `tag` (AC20).
  - Trim with zod's `.trim()` (JS `String.prototype.trim`). Then check the length in Unicode code points, `[...value].length <= SEARCH_MAX_LENGTH`, NOT zod's `.max()` (which counts UTF-16 units, so 200 emoji would wrongly fail), exactly like the title rule above it. Over the limit is 400 with `fields.search` (e.g. `Search must be at most ${SEARCH_MAX_LENGTH} characters`) (AC19, D20). Leading and trailing spaces never count toward the limit. Import `SEARCH_MAX_LENGTH` from contracts/types.ts; do not hard-code 200.
  - Empty or whitespace-only after trimming means no search (`search=`, `search=%20%20`) (AC9, D1).
  - Transform to terms: split the trimmed value with `/\s+/` (the same whitespace set as `trim`, so a trimmed non-empty string never yields empty terms). Optionally drop exact duplicates (`work work`); results must be the same either way. Output e.g. `{ tag?: string; favorite: boolean; terms: string[] }` with `terms` empty for no search. Do not case-fold or escape here: folding in JS with `toLowerCase()` would fold non-ASCII letters, which the SQL side must not do (014), and LIKE escaping belongs next to the SQL (014).
  - Keep `tag`, `favorite` and `search` in one `z.object`, so an invalid `search` plus an invalid `favorite` (or `tag`) reports every key together (AC21). Update the `satisfies z.ZodType<..., ListBookmarksQuery>` line for the new output.
  - Behaviour without `search` must not change at all (AC1, AC58): same SQL, same response, same 400s for `tag` and `favorite`.
  - Tests in server/src/bookmarks.test.ts (supertest), named with the AC id:
    - AC1: with the spec's A/B/C/D fixture (create oldest to newest via POST, then PATCH D to favorite; put it in a shared helper, 014 reuses it), `GET /bookmarks` returns [D, C, B, A] with all tags and strict-boolean `favorite`. Keep every existing list test passing unchanged.
    - AC9: `?search=` and `?search=%20%20%20` return 200 and the same body as `GET /bookmarks`.
    - AC19: a 200-code-point value is 200; the same value with spaces around it is 200; 201 code points is 400 with the `ValidationError` shape and a non-empty `fields.search`. Also: 200 emoji (`"🎉".repeat(200)`, 400 UTF-16 units) is 200, and 201 emoji is 400. Percent-encode the values in the request (`encodeURIComponent`).
    - AC20: `?search=a&search=b` and `?search[x]=a` are 400 with `fields.search` set.
    - AC21: `?search=a&search=b&favorite=false` is 400 with both `fields.search` and `fields.favorite`; also with `tag=a&tag=b` added, all three keys are set.
Done when: `npm run test:server` passes (paste the output); listed ACs covered by tests; existing server tests pass unchanged
Out of scope: the matching SQL (014); any schema or index change (none is needed, AC22); any change to POST, PATCH or DELETE; client code.
If blocked: write to tasks/blocked.md and stop
