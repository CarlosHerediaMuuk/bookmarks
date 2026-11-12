# 002-server-create-with-tags
Owner: backend-dev
Inputs: specs/bookmark-tags.md, contracts/openapi.yaml v0.3.0 (POST /bookmarks, GET /bookmarks unfiltered, schemas NewBookmark/Bookmark/ValidationError), contracts/types.ts (TAGS_MAX_COUNT, TAG_MAX_LENGTH, TAG_SEPARATOR), server/src/bookmarks.ts
Depends on: 001
Covers: AC1, AC2, AC3, AC4, AC5, AC6, AC7, AC8, AC9, AC10, AC11, AC12, AC13, AC14, AC15, AC19 (tags on unfiltered list), AC21 (finish the GET assertion from 001)
Do: In server/src/bookmarks.ts:
  - Extend `newBookmarkSchema` with optional `tags`. Order matters: (1) type check: absent is OK (= []); otherwise it must be an array of strings, and `null`, a string, or an array with non-strings fails with `fields.tags`; (2) trim each; (3) drop blanks; (4) merge case-insensitive (ASCII) duplicates, keeping the first spelling and position; (5) validate: each tag at most TAG_MAX_LENGTH code points (count with `[...tag].length`, as title does), no `,` in any tag, at most TAGS_MAX_COUNT tags. Return one message per field under `fields.tags`. Keep the existing behaviour where url and title errors are reported alongside tags errors (AC15).
  - Insert the bookmark and its tags in a single transaction (`db.transaction`), so that a failure leaves nothing behind.
  - Return `tags` on every Bookmark from POST and GET. Load tags for the list efficiently (e.g. one query for all tag rows ordered by `bookmark_id, position`, grouped in JS, or `json_group_array` ordered by position), not one query per bookmark. Bookmarks with no tag rows get `[]`.
  - Keep ordering unchanged: `created_at DESC, id DESC`.
  - Messages are up to you but must be clear enough to show users as-is (D20), e.g. "Tags can't contain commas", "Each tag must be at most 30 characters", "A bookmark can have at most 10 tags", "Tags must be a list of text values".
  - Tests in server/src/bookmarks.test.ts with supertest: one per AC above. For AC8, AC10 (31 chars), AC12, AC14, AC15 also assert that `GET /bookmarks` returns `[]` afterwards. AC11: 30 emoji that are each one code point (e.g. U+1F600) with surrounding spaces. Update existing tests that `toEqual` a full Bookmark so they expect `tags: []`.
Done when: `npm run test:server` passes; listed ACs covered by tests
Out of scope: the `tag` query filter and delete behaviour (003); editing tags; non-ASCII case folding (D18); GET /tags (D12).
If blocked: write to tasks/blocked.md and stop
