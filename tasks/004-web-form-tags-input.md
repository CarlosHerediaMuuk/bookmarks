# 004-web-form-tags-input
Owner: frontend-dev
Inputs: specs/bookmark-tags.md (AC22 to AC28, D20, D21), contracts/openapi.yaml v0.3.0 (POST /bookmarks, NewBookmark.tags, ValidationError fields.tags), contracts/types.ts, web/src/Bookmarks.tsx
Depends on: contract only (fetch is mocked in unit tests). Runs against the real server once 002 is merged.
Covers: AC22, AC23, AC24, AC25, AC26, AC27, AC28
Do: In web/src/Bookmarks.tsx (and styles.css if needed):
  - Add a third field next to URL and Title: `<label>` "Tags" on an input (e.g. id `bookmark-tags`) plus the visible hint "Separate tags with commas". Link the hint to the input with `aria-describedby`. When there is an error, `aria-describedby` must include the error id (`bookmark-tags-error`), and may include the hint too.
  - On submit, split the value on `,`, trim each piece, drop empty pieces, and always send `tags: string[]` in the POST body (`[]` when the input is empty). Do no other client-side validation (D20). Don't dedupe; the server does that.
  - Show `fields.tags` under the Tags input with `aria-invalid="true"` and `aria-describedby` pointing at the message, following the existing url/title pattern (AC26). Keep all three values on 400, non-400, and network errors. Clear all three inputs on success (AC23).
  - Render the created bookmark's tags in the list using what the server returns. Minimal plain rendering is fine here; task 005 turns them into filter buttons. If 005 is done in the same branch, do it there instead.
  - Update web/src/Bookmarks.test.tsx: the `bookmark()` fixture must now include `tags` (Bookmark.tags is required in types.ts v0.3.0), and the existing POST body assertion now expects `tags: []`. Add a test per AC. AC27: the button is disabled while the fetch promise is pending.
Done when: `npm run test:web` passes; listed ACs covered by tests
Out of scope: tag filter UI and filter state (005); autocomplete (non-goal); editing tags on existing bookmarks.
If blocked: write to tasks/blocked.md and stop
