# 016-web-search-results-states
Owner: frontend-dev
Inputs: specs/search.md (AC28 to AC33, AC44, AC45, AC58, D13, D15, D16, D23, D24), specs/bookmark-tags.md (D10, D22), specs/favorites.md (D12 empty-state copy), tasks/ui-decisions.md, web/src/Bookmarks.tsx, web/src/Bookmarks.test.tsx
Depends on: 015 (same component; uses `appliedSearch`, `searchText`, `lastLoadFailedRef` and the request rules from it; 015 already added `aria-label="Tag filter"` to the tag status span)
Covers: AC28, AC29, AC30, AC31, AC32, AC33, AC44, AC45
Do: In web/src/Bookmarks.tsx (and styles.css), render what the user sees and hears for a search:
  - Result status, a polite live region (AC44, D23): `<p role="status" aria-label="Search results">` (or `<span>`) placed in or right after the search landmark, ALWAYS mounted (empty when there is nothing to say) so changes are announced. It is separate from the existing tag status region and must not contain the "Clear search" button. Check that the tag span still has `aria-label="Tag filter"` (added in 015); if 015 did not add it, add it here. Text, exact copy with curly quotes (D16), with `q = appliedSearch` (the query of the shown list, never the live input text, so AC39 holds):
    - only when `appliedSearch !== ""`, the list has loaded (`bookmarks !== null`) and there is no load error;
    - 0: `No results for “<q>”`; 1: `1 result for “<q>”`; n: `<n> results for “<q>”` (AC28, AC31).
    - Empty while loading (AC29), after an error (AC30), and with no search (AC37, AC42).
  - Count: unchanged rule, the number of bookmarks shown (AC28: 1 for `react`, 2 for `read`); hidden when 0 (AC31).
  - Search empty state (D13): when `appliedSearch !== ""` and the loaded list is empty, show only `<div className="empty"><p>No bookmarks match “<q>”.</p><p className="muted">Try a different search, or clear it.</p></div>` (AC31). Add `appliedSearch === ""` to the conditions of all four existing empty states, so "No bookmarks yet.", "No bookmarks tagged “…”.", "No favorite bookmarks yet." and "No favorite bookmarks tagged “…”." never show during a search (AC32, AC33). The "Tag: <tag>" indicator, "Clear filter" and the pressed "Favorites only" button stay rendered (AC33). Exactly one empty state at a time.
  - Loading and failure (D15): reuse the existing "Loading bookmarks…" text and "Could not load bookmarks: ..." alert for search loads; nothing new. The search input keeps its value, "Clear search" stays while the input is non-empty (AC30), and editing the query, Enter, Escape or "Clear search" retries even if the trimmed query is unchanged (D24; rule implemented in 015 via `lastLoadFailedRef`; test it here).
  - Focus (AC45, ui-decisions.md): loading, results, errors and empty results never move focus. Never set `pendingFocus` from the search flow; the input is not remounted, so focus stays in it.
  - Existing tests (AC58 as amended by D23): with two status regions, unnamed `getByRole("status")` throws (multiple matches). The ONLY permitted edits to existing tests are switching unnamed status lookups to `getByRole("status", { name: "Tag filter" })`. In web/src/Bookmarks.test.tsx these are (line numbers as of this writing; find any others with a search for `getByRole("status")`):
    - ~481 `const status = screen.getByRole("status");`
    - ~486 `expect(screen.getByRole("status")).toBe(status);`
    - ~496 `expect(screen.getByRole("status")).toBe(status);`
    - ~808 `expect(screen.getByRole("status")).toHaveTextContent("Tag: work");`
    - ~809 `expect(screen.getByRole("status")).not.toHaveTextContent("Clear filter");`
    No other change to any existing test (no new assertions, no renamed tests, no changed fixtures); every existing test must pass with no behavior change.
  - E2E helper (user-approved one-off ownership exception, 2026-11-12, like task 006): also edit tests/e2e/helpers.ts, line 47 ONLY: `filterStatus: page.getByRole("status")` -> `filterStatus: page.getByRole("status", { name: "Tag filter" })` (D23). Reason: with the second status region added here, the unnamed locator fails Playwright's strict mode in the existing bookmark-tags and favorites E2E specs, and CLAUDE.md forbids committing failing tests. Change nothing else under tests/ (no other helper, no spec file).
  - Tests in web/src/Bookmarks.test.tsx with mocked fetch (and the `fireEvent` + `vi.useFakeTimers()` / `act(() => { vi.advanceTimersByTime(ms) })` setup from 015; no `@testing-library/user-event`), named with the AC id, using the spec's A/B/C/D fixture objects. Query the result region as `getByRole("status", { name: "Search results" })`:
    - AC28: `react` -> only A, count `1`, status `1 result for “react”`; `read` -> D then C, count `2`, status `2 results for “read”`.
    - AC29: hold the search GET: "Loading bookmarks…" shown, input value kept and focused, status region present but empty.
    - AC30: search GET returns 500, and separately rejects: the alert starts with "Could not load bookmarks: ", input value and focus kept, "Clear search" shown, status empty. Then edit the query (and, in another test, click "Clear search"): a new GET is sent and its result shown with no leftover alert. D24 cases: a failed `react` search, then adding and removing a character so the trimmed query is `react` again, still sends `/bookmarks?search=react` after 300 ms; and a failed `react` search followed by Enter with the same text sends it again at once.
    - AC31: `zzz` -> both texts of the search empty state, status `No results for “zzz”`, no count.
    - AC32: GET returns `[]` for both `/bookmarks` and the search: "No bookmarks match “zzz”." and not "No bookmarks yet.".
    - AC33: tag `work` and "Favorites only" on, then search `zzz` returns `[]`: only the search empty state; "Tag: work" and `aria-pressed="true"` remain; none of the four other empty texts.
    - AC44: there are exactly two status regions, named "Tag filter" and "Search results" (D23); the "Search results" one exists (empty) before any search, does not contain the "Clear search" button, and is a different element from the "Tag filter" one.
    - AC45: after each of success, failure and an empty result, `document.activeElement` is still the search input.
    - Existing empty-state, loading and error tests pass with only the status-lookup edits listed above (AC58, D23).
Done when: `npm run test:web` passes (paste the output); the E2E run (`npm run test:e2e` setup) for the existing bookmark-tags and favorites specs passes after the helpers.ts:47 change (`npx playwright test -c tests/e2e/playwright.config.ts bookmark-tags favorites`, paste the output); listed ACs covered by tests
Out of scope: request timing, debounce, Enter/Escape/Clear behaviour (015); create, star and delete while searching (017); highlighting matches (D9); any other change under tests/e2e beyond the helpers.ts:47 locator (new search E2E specs and helpers are 018).
If blocked: write to tasks/blocked.md and stop
