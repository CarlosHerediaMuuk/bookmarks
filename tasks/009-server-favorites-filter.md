# 009-server-favorites-filter
Owner: backend-dev
Inputs: specs/favorites.md (AC10 to AC15, D4, D5, D6), contracts/openapi.yaml v0.4.0 (GET /bookmarks `favorite` query parameter and its 400; DELETE /bookmarks/{id}), contracts/types.ts (ListBookmarksQuery, FAVORITE_FILTER_VALUE), server/src/bookmarks.ts
Depends on: 007, 008 (same file; do it after 008)
Covers: AC10, AC11, AC12, AC13, AC14, AC15
Do: In server/src/bookmarks.ts:
  - Extend `listQuerySchema` with `favorite`: accepted values are exactly `"true"` (favorites only) and `""` or absent (no filter). Anything else, including `false`, `1`, `TRUE`, ` true`, an array (`?favorite=true&favorite=true`) or an object (`?favorite[x]=true`), is 400 with `fields.favorite` (e.g. "Use favorite=true to show only favorites"). No trimming or case folding. Transform it to a boolean for the handler. If `tag` and `favorite` are both invalid, both keys are set (zod does this when both are in one object schema).
  - Build the WHERE clause from a list of conditions joined with `AND`: the existing tag subquery when `tag` is set, and `favorite = 1` when the favorite filter is on (D5). Use the same combined WHERE in the tags query (`WHERE bookmark_id IN (SELECT id FROM bookmarks <where>)`), so tags are still loaded in one query and each bookmark still gets all its tags, not just the matching one. Ordering stays `created_at DESC, id DESC` (D6).
  - `DELETE /bookmarks/{id}` needs no change if 007 used the column (the row and its favorite state go together). If 007 used a separate table, check the cascade removes the row.
  - Tests in server/src/bookmarks.test.ts, named with the AC id:
    - AC10: A (favorite, oldest), B, C (favorite, newest): `?favorite=true` returns exactly [C, A], each `favorite: true` with all its tags.
    - AC11: bookmarks exist, none favorite: `?favorite=true` returns 200 `[]`.
    - AC12: A (fav, `["work"]`), B (not, `["work"]`), C (fav, `["home"]`), D (fav, `["Work"]`): `?favorite=true&tag=work` returns exactly [D, A]; also assert the same with the parameters in the other order.
    - AC13: `?favorite=true&tag=nope` returns 200 `[]`.
    - AC14: `?tag=work` returns [D, B, A] with favorites `true`, `false`, `true`.
    - AC15: delete favorite A (204), `?favorite=true` does not include it, then POST A's url and title: the new bookmark is `favorite: false` with a new id.
    - Edge cases: `?favorite=` returns the full list; `?favorite=false`, `?favorite=1`, `?favorite=TRUE`, `?favorite=true&favorite=true` are 400 with `fields.favorite`; `?favorite=false&tag=a&tag=b` sets both `fields.favorite` and `fields.tag`. Existing tag-filter tests still pass unchanged.
Done when: `npm run test:server` passes (paste the output); listed ACs covered by tests
Out of scope: a "not favorites" filter; sorting or pinning favorites (D6); pagination; favorites in the page URL (D9, frontend anyway).
If blocked: write to tasks/blocked.md and stop
