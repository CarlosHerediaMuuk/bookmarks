# 003-server-filter-and-delete
Owner: backend-dev
Inputs: specs/bookmark-tags.md, contracts/openapi.yaml v0.3.0 (GET /bookmarks `tag` query parameter and its 400, DELETE /bookmarks/{id}), server/src/bookmarks.ts
Depends on: 001, 002
Covers: AC16, AC17, AC18, AC19, AC20
Do: In server/src/bookmarks.ts:
  - `GET /bookmarks?tag=<value>`: validate the query with zod. `tag` absent, or empty after trim, means no filter. If `tag` is not a single string (Express gives an array for `?tag=a&tag=b` and an object for `?tag[x]=a`), return 400 `ValidationError` with `fields.tag`. Otherwise trim it and return only bookmarks that have a tag equal to it, ignoring ASCII case (e.g. `tag = ? COLLATE NOCASE` / `EXISTS` subquery). Ordering stays `created_at DESC, id DESC`. Each returned bookmark includes all of its tags, not just the matching one.
  - Unknown tags, or values that could never be valid tags (over 30 characters, contain a comma), return 200 `[]`, not 400.
  - `DELETE /bookmarks/{id}` also removes the bookmark's tags (via the FK cascade from 001, or an explicit delete in the same transaction). Response codes are unchanged.
  - Tests in server/src/bookmarks.test.ts: AC16 to AC19 using the A/B/C fixture (create sequentially; if createdAt can tie, the id tie-break still yields the expected order). AC20: delete, then filter returns `[]`; also assert no orphan rows remain in the tag table. Add tests for the contract's edge cases: `?tag=` returns the full list, `?tag=%20work%20` matches `work`, `?tag=a&tag=b` returns 400 with `fields.tag`, `?tag=%23c%2B%2B` matches `#c++`, and `?tag=wor` does not match `work`.
Done when: `npm run test:server` passes; listed ACs covered by tests
Out of scope: multi-tag filtering, a GET /tags endpoint (D12), pagination, non-ASCII case folding (D18).
If blocked: write to tasks/blocked.md and stop
