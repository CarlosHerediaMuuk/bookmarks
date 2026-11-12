# 010-web-star-button
Owner: frontend-dev
Inputs: specs/favorites.md (AC16 to AC22, AC38, AC39, D1, D2, D3, D7, D8, D12), contracts/openapi.yaml v0.4.0 (Bookmark.favorite, PATCH /bookmarks/{id}, BookmarkUpdate), contracts/types.ts, web/src/Bookmarks.tsx, web/src/Bookmarks.test.tsx
Depends on: contract only (fetch is mocked in unit tests). Runs against the real server once 008 is merged.
Covers: AC16, AC17, AC18, AC19, AC20, AC21, AC22, AC38, AC39
Do: In web/src/Bookmarks.tsx (and styles.css):
  - First: fix the `bookmark()` fixture in web/src/Bookmarks.test.tsx to include `favorite: false` by default (overridable). `Bookmark.favorite` is required in contracts/types.ts v0.4.0, so the fixture does not type-check until this is done. Keep existing tests passing.
  - Star button on each bookmark row, just before the delete button (D2): `<button type="button">` with `aria-label={`Favorite ${b.title}`}`, `aria-pressed={b.favorite ? "true" : "false"}`, `title` "Remove from favorites" when favorite and "Add to favorites" otherwise, and an `aria-hidden` SVG star that is filled (`fill="currentColor"`) for favorites and outlined (`fill="none"`) for the others, in the style of `TrashIcon` (AC16).
  - Click sends one `PATCH /bookmarks/${b.id}` with `Content-Type: application/json` and body `JSON.stringify({ favorite: !b.favorite } satisfies BookmarkUpdate)`. It sets the opposite of what is shown; it does not ask the server to toggle (D3).
  - No optimistic update (D7): `aria-pressed` and the icon change only from the server's response. Track in-flight stars per bookmark (e.g. `favoritingIds: Set<number>` state, not a single id like `deletingId`), so the clicked star is disabled while its request is pending and other stars stay enabled (AC19). Re-enable in `finally`.
  - On 200: replace the bookmark in the shown list with the returned Bookmark (functional `setBookmarks`, matching by id, leave a `null` list alone). Its position and the count do not change (AC17, AC18). Task 011 adds removal when "Favorites only" is on; leave a clear place for that (e.g. one `applyFavoriteResult(updated)` function).
  - On 404: remove the bookmark from the list with no alert, exactly like `handleDelete` does (D8, AC21). Because the focused star goes away with the row, move focus to the "Saved" heading via the existing `pendingFocus` mechanism (the same as 011's unmark-in-favorites case).
  - Accepted race (no fix required): the PATCH result is applied by id to whatever list is shown when it resolves. If "Favorites only" (011) was turned on while a mark request was in flight, the newly marked favorite can be missing from the favorites view until the next load. Do not add a refetch for this.
  - On any other non-OK status or a network error: show `<p className="banner banner-error" role="alert">Could not update favorite: {message}</p>` using the same `Request failed (<status>)` message style as delete (AC20). The star keeps its previous state and is enabled again. Clear this alert when any star is clicked again.
  - The add form gets no favorite control and the POST body does not change (D1, AC38). A newly created bookmark comes back with `favorite: false` and shows an unpressed star (AC38, AC39). Existing create behaviour is otherwise unchanged (AC39).
  - Tests in web/src/Bookmarks.test.tsx with mocked fetch, named with the AC id:
    - AC16: name, `aria-pressed`, `title`, and filled vs outline icon for a favorite and a non-favorite.
    - AC17, AC18: exact PATCH URL, method, and body; exactly one fetch call for the click; `aria-pressed` flips after the response; the row order and the count are unchanged.
    - AC19: with the PATCH promise left pending, the clicked star is disabled and still shows the old `aria-pressed`, and another bookmark's star is enabled.
    - AC20: 500 response and a rejected fetch: the alert text starts with "Could not update favorite: ", `aria-pressed` is unchanged, the button is enabled.
    - AC21: 404 removes the row, the count goes down by one, there is no "Could not update favorite" alert, and focus is on the "Saved" heading.
    - AC22: unmount and remount with the GET mock returning the bookmark as `favorite: true`: its star shows `aria-pressed="true"` (the real reload is covered in 012).
    - AC38, AC39: the form has no favorite control (no element with an accessible name containing "favorite" inside the form); after a successful create the new top row's star has `aria-pressed="false"`.
Done when: `npm run test:web` passes (paste the output); listed ACs covered by tests
Out of scope: the "Favorites only" button, view state, empty states, and create-while-filtered rules (011); keyboard shortcuts; optimistic updates (D7); favorite on create (D1).
If blocked: write to tasks/blocked.md and stop
