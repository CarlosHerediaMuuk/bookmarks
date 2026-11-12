# 008-server-favorite-field-and-patch
Owner: backend-dev
Inputs: specs/favorites.md (AC1 to AC9, D1, D3, D6), contracts/openapi.yaml v0.4.0 (Bookmark.favorite, PATCH /bookmarks/{id}, BookmarkUpdate, ValidationError keys `id` and `favorite`), contracts/types.ts (Bookmark, BookmarkUpdate), server/src/bookmarks.ts
Depends on: 007
Covers: AC1, AC2 (finish the GET assertion from 007), AC3, AC4, AC5, AC6, AC7, AC8, AC9
Do: In server/src/bookmarks.ts:
  - `favorite` on every Bookmark: add `favorite` to `Row` and to every `SELECT`/`RETURNING` column list (GET list, POST insert, PATCH). `toBookmark` must map SQLite's 0/1 to a real JSON boolean (`row.favorite === 1`); tests must assert with `toBe(true)` / `toBe(false)` so `0`/`1` would fail. `POST /bookmarks` and `newBookmarkSchema` do not change; a `favorite` key in a POST body is ignored as today, and new bookmarks are always `favorite: false` (D1).
  - New `router.patch("/:id", ...)`:
    - Validate the path with the existing `bookmarkParamsSchema` and the body with a strict zod object: `z.strictObject({ favorite: z.boolean({ error: "Favorite must be true or false" }) })` (wording is up to you; it must be non-empty and readable by users). `"true"`, `1`, `null`, and a missing key all fail with `fields.favorite` (AC9). Express 4 gives `{}` when there is no JSON body, which then fails with `fields.favorite` as the contract requires. Unknown keys (e.g. `title`) and a non-object body (e.g. `[]`) fail at the root: message in `error.message`, empty `fields`. Root messages must be human-readable, not zod defaults (no "Invalid input: expected object, received array" or "Unrecognized key"): use "Request body must be a JSON object" for a non-object body (e.g. `[]`, `"x"`, `1`) and "Only favorite can be changed" for extra keys (set them via the schema's `error` option or by mapping the root issue codes).
    - Run both parses before responding and merge them into one `ValidationError`, so a bad id and a bad body give both `fields.id` and `fields.favorite`. Use the body's form-level message if there is one, else "Validation failed".
    - Only after validation: `UPDATE bookmarks SET favorite = ? WHERE id = ? RETURNING id, url, title, created_at, favorite`. No row means 404 `validationError({}, "Bookmark not found")` (same as DELETE) (AC7). Do not add `AND favorite != ?` to the WHERE: SQLite returns the row even when the value is unchanged, which is what makes mark-again and unmark-again return 200 (AC5, D3).
    - Respond 200 with the full Bookmark including its tags in position order (one small query for that bookmark's tags). Never touch `created_at`, url, title, or tags, so the bookmark keeps its place in the list (AC3, AC6).
  - Tests in server/src/bookmarks.test.ts with supertest, one or more per AC (name them with the AC id):
    - AC1: POST returns `favorite: false`; GET returns it as `false`.
    - AC2: extend the pre-favorites test from 007 (and the pre-tags test) to `GET /bookmarks` and assert each old bookmark has `favorite: false` and its tags unchanged.
    - AC3: A with tags `["work"]`, PATCH `{ favorite: true }` returns 200 with `favorite: true`; GET returns A with identical id, url, title, tags, createdAt.
    - AC4, AC5: unmark, mark twice, unmark a non-favorite; each is 200 with the expected state, and GET agrees.
    - AC6: A, B, C; mark A; GET is [C, B, A] and only A is `favorite: true`.
    - AC7: PATCH /bookmarks/999 with `true` and with `false`: 404, `fields` is `{}`, and GET is unchanged.
    - AC8: ids `0`, `-1`, `abc` (with a valid body): 400 with `fields.id`.
    - AC9: bodies `{ favorite: "true" }`, `{ favorite: 1 }`, `{ favorite: null }`, `{}`, and no body at all: 400 with a non-empty `fields.favorite`, and A is still not a favorite. Also: `{ favorite: true, title: "x" }` is 400 with `error.message` "Only favorite can be changed", empty `fields`, and changes nothing; a `[]` body is 400 with `error.message` "Request body must be a JSON object" and empty `fields`; malformed JSON is 400 (existing handler); bad id plus bad body sets both keys.
    - Update existing tests that `toEqual` a full Bookmark so they expect `favorite: false`.
Done when: `npm run test:server` passes (paste the output); listed ACs covered by tests
Out of scope: the `favorite` query filter on GET (009); editing url, title, or tags (non-goal); favorite on create (D1); bulk updates (non-goal).
If blocked: write to tasks/blocked.md and stop
