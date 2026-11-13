# Search saved bookmarks

Status: Implemented (contract v0.5.0, tasks 013–018).
Related contract: contracts/openapi.yaml is v0.5.0. It adds a search input on `GET /bookmarks`,
combined with the existing `tag` and `favorite` filters. The API shape is the architect's call.

The user's request was "search saved bookmarks". The user answered all seven open questions on
2026-11-12 (see Open questions). Those answers are recorded as D17–D22, and the user accepted
the PM defaults D1–D16 as written. After a design review the same day, the user made D23–D27.
All decisions are listed under Decisions.

## Problem

The app keeps one shared list of bookmarks (no users, no login), ordered newest first. The
list can be narrowed by one tag (specs/bookmark-tags.md) and to favorites only
(specs/favorites.md). Both need the bookmark to have been labelled or starred in advance. To find
an unlabelled link, people have to remember roughly when they saved it and scroll, or use
the browser's find-in-page. As the list grows this stops working. Search lets people type a
few characters they remember from the title, the address, or a tag and see only the
bookmarks that match.

## User stories

- US1: As someone browsing the list, I want to type part of a bookmark's title and see only the bookmarks that match, so I can find a link without scrolling.
- US2: As someone browsing the list, I want search to also look at the URL and tags, so I find a link even if I only remember its site or label.
- US3: As someone searching, I want results to update as I type, without having to match letter case exactly.
- US4: As someone searching, I want to combine search with the tag filter and "Favorites only", so I can narrow the list further.
- US5: As someone searching, I want to clear the search in one action, so I can go back to the list I had before.
- US6: As someone using a keyboard or screen reader, I want to reach the search box, hear how many bookmarks match, and clear the search without a mouse.

## Scope

- One search box in the "Saved" card. Whatever is typed in it is the search query. A non-blank query
  narrows the shown list to the bookmarks that match it.
- Searched fields (D17): a bookmark's title, its full stored URL (D21), and each of its tags.
- Matching rules (D1–D5, D19, D20):
  - The query is trimmed. An empty or whitespace-only query means "no search", and the list is
    the same as with no search at all.
  - The query is split on runs of whitespace into terms. A bookmark matches when every term
    is found somewhere in it, in any order (D19). Different terms can match different fields.
    One term must match inside a single field value: within the title, within the URL, or
    within one tag.
  - A term matches when it appears anywhere inside the field (substring), including in the
    middle of a word (`ecip` matches "Pasta recipes"). For tags, this is a substring match,
    unlike the exact-match tag filter.
  - Matching ignores letter case for ASCII letters. Case folding for non-ASCII letters isn't
    required, the same as D18 in specs/bookmark-tags.md. Accents aren't ignored (`cafe` doesn't
    match `café`).
  - Every character in the query is matched literally. That includes characters with a special meaning in SQL
    `LIKE` patterns, globs or regular expressions: `%`, `_`, `\`, `*`, `?`, `[`, `]`, `.`,
    `^`, `$`, `'`, `"`. For example, `_` matches only bookmarks that contain an underscore,
    and `%` matches only bookmarks that contain a percent sign.
  - The trimmed query is at most 200 characters (Unicode code points). Above that the API returns
    400, and the UI stops input at 200 (D20).
- Search is done on the server, like the tag filter (D8 in specs/bookmark-tags.md) and the
  favorites view (D4 in specs/favorites.md) (D6). Product requirement: results must be
  complete and correct for any number of bookmarks. The client must never search only the
  bookmarks it already has loaded. The only client-side match check is the one in D26, which
  decides whether to keep the search after a bookmark is created and never filters the list.
- Search combines with the tag filter and "Favorites only" using AND (D7). Each has its
  own control: "Clear search" clears only the search, "Clear filter" clears only the tag, and the
  "Favorites only" button turns off only the favorites view.
- Ordering doesn't change: newest first (createdAt descending, ties broken by id descending),
  with or without search. There is no relevance ranking (D8).
- Every bookmark in the search results has all of its tags and its favorite state, as
  in any other list.
- The "Saved" count shows the number of bookmarks in the current list, so while searching it
  counts only the matches. This is the same as D10 in specs/bookmark-tags.md.
- The search runs as the user types, 300 ms after the last change, and right away
  when the user presses Enter (D18).
- Backward compatibility: a list request without a search returns exactly what v0.4.0
  returns, and the `tag` and `favorite` parameters behave as they do today. No data
  migration is needed. Bookmarks that already exist can be searched without being saved again.

The exact API shape is the architect's call and goes in contracts/openapi.yaml. That
covers the query parameter name (written as "search" below), how an invalid value is reported, and
the field key in `ValidationError` (written as `fields.search` below). This spec describes
behaviour only. Error responses must use the existing `ValidationError` shape.

## Non-goals

- Relevance ranking, sorting by match quality, or "best match first" (D8).
- Fuzzy matching, typo tolerance, stemming (`recipe` matching `recipes` works only because
  it's a substring), synonyms, or accent-insensitive matching.
- Search operators: quoted phrases, `OR`, `-exclude`, field prefixes such as `tag:` or
  `url:`, wildcards, or regular expressions.
- Searching page content, descriptions, or anything other than the fields listed in Scope.
- Stripping the scheme or `www.` from URLs before matching, or searching only the host (D21).
- Highlighting the matched text in results (D9).
- Search suggestions, autocomplete, or search history.
- Keeping the search in the page URL or across reloads. It's lost on reload, like the tag filter
  and favorites view (D10).
- Pagination or a cap on the number of results.
- Searching from anywhere other than the "Saved" card, such as a global keyboard shortcut
  like `/` or Ctrl+K (D11).
- Changes to the "Add a bookmark" form, `POST /bookmarks`, `PATCH /bookmarks/{id}`, or
  `DELETE /bookmarks/{id}`.

## Edge cases

- Empty query, or one made only of spaces: no search is applied, no search request is
  sent, and the list matches the other active filters.
- Leading and trailing spaces don't change the result. Typing a trailing space after
  `react` doesn't send a new request (D12), unless the last list load failed (D24).
- Several spaces between terms count as one separator (`pasta   home` is the same as `pasta home`) (D19).
- The same term repeated (`work work`) gives the same result as `work`.
- A term that only appears across two fields or two tags doesn't match. For example, `work read` with
  tags `work` and `reading` matches, because each term matches a different tag, but the single term
  `workread` doesn't.
- A term matching the URL: because the full stored URL is searched (D21), `https` or `www` matches
  every bookmark whose stored URL contains it.
- `%`, `_`, and `\` on their own match only bookmarks that contain that character. They must not
  match every bookmark (which is what an unescaped SQL `LIKE` would do) or cause an error.
- Quotes and other SQL-significant characters (`'`, `"`, `;`, `--`) are treated as text: the
  request succeeds and returns only bookmarks that contain them.
- Characters that need percent-encoding in a URL (`#`, `&`, `+`, `?`, `=`, `/`, space) are
  searched for literally. The client must encode the query so that, for example, `c++` isn't
  read as `c  `.
- Emoji and other Unicode characters are allowed and matched exactly.
- A query of exactly 200 characters after trimming is accepted. 201 is rejected (D20).
  The UI stops input at the limit. The browser's `maxlength` counts UTF-16 code units, so for
  emoji the UI may allow fewer than 200 characters. That's acceptable. The server limit is
  authoritative.
- No bookmarks at all, plus a search: the search empty state shows, not "No bookmarks yet." (D13).
- No match while the tag filter and/or "Favorites only" are also on: one search empty state
  shows, and the tag and favorites empty states don't (D13).
- Results arriving out of order (a slow response for `rea` arrives after the response for
  `react`): only the response for the latest request is shown. This is the same rule that
  `loadList` already applies.
- Typing while the first page load is still in flight or has failed: the search request replaces
  it. Typing (or clearing) after a failed search retries, even if the trimmed query is unchanged (D24).
- Clicking a tag, "Favorites only", or "Clear filter", or creating a bookmark, while the 300 ms
  pause is pending: the pending search is cancelled, and the resulting request uses the current
  trimmed value in the search box (D25).
- Deleting the last matching bookmark: the search empty state shows and the search stays (D14).
- Unmarking a favorite while searching with "Favorites only" off: it stays in the results with
  its star updated. With "Favorites only" on, it's removed, as specified in AC31 of specs/favorites.md.
- Creating a bookmark while a search is active (D22): if the new bookmark matches the search, the
  search stays and the bookmark appears at the top. If it doesn't, the search is cleared. Either
  way the existing rules for "Favorites only" (always turns off) and the tag filter (stays only if
  the new bookmark has the tag) still apply. The new bookmark is always visible after saving.
  "The search" is the current trimmed value in the search box (D25), and the match is checked in
  the browser with the server's rules (D26).
- A tag that contains the search text, clicked while searching: the tag filter is set and the
  search stays.

## Acceptance criteria

API fixture used below (created oldest to newest, all via `POST /bookmarks`, then D marked
as a favorite):

- A: title "React hooks guide", url `https://react.dev/learn`, tags `["frontend"]`
- B: title "Pasta recipes", url `https://cooking.example.com/pasta`, tags `["Recipes", "home"]`
- C: title "100% Rust", url `https://example.org/rust_book`, tags `["work", "reading"]`
- D: title "Weekend reading list", url `https://blog.example.net/weekend`, tags `["Reading"]`, favorite

### API

- AC1: Given the fixture, When the client lists bookmarks with no search (and no other filter), Then the response is 200 with [D, C, B, A], each with all its tags and its favorite state, identical to the v0.4.0 response.
- AC2: Given the fixture, When the client lists bookmarks with search `react`, Then the response is 200 with exactly [A].
- AC3: Given the fixture, When the client lists bookmarks with search `REACT` or `ReAcT`, Then the response is 200 with exactly [A].
- AC4: Given the fixture, When the client searches `ecip`, Then the response is 200 with exactly [B] (a match inside a word).
- AC5: Given the fixture, When the client searches `frontend`, which appears only in A's tag, Then the response is 200 with exactly [A] (D17).
- AC6: Given the fixture, When the client searches `cooking`, which appears only in B's URL, Then the response is 200 with exactly [B] (D17, D21).
- AC7: Given the fixture, When the client searches `read`, Then the response is 200 with exactly [D, C] in that order. D matches on its title and tag, and C matches on its tag `reading` (a substring of a tag).
- AC8: Given the fixture, When the client searches `  react  ` (surrounded by spaces), Then the response is 200 with exactly [A].
- AC9: Given the fixture, When the client sends an empty search value, or one made only of spaces, Then the response is 200 with [D, C, B, A], the same as AC1.
- AC10: Given the fixture, When the client searches `pasta home`, Then the response is 200 with exactly [B] (terms matched in different fields). When it searches `pasta   home` (several spaces), Then the result is the same. When it searches `pasta work`, Then the response is 200 with an empty list (D19).
- AC11: Given the fixture, When the client searches `nope`, Then the response is 200 with an empty list.
- AC12: Given the fixture, When the client searches `%`, Then the response is 200 with exactly [C]. When it searches `100%`, Then the response is 200 with exactly [C].
- AC13: Given the fixture, When the client searches `_`, Then the response is 200 with exactly [C]. When it searches `r_st`, Then the response is 200 with an empty list.
- AC14: Given the fixture, When the client searches `\`, `'`, `"`, `*`, `[a]`, `.*`, or `'; DROP TABLE bookmarks; --`, Then each response is 200 with an empty list, and a following list request with no search still returns [D, C, B, A].
- AC15: Given an empty database, When the client creates bookmarks titled "C++ tips", "Q&A notes", "50/50 split", and "Café 🎉 notes" and then searches `c++`, `q&a`, `50/50`, `café`, and `🎉` (each percent-encoded), Then each response is 200 with exactly the one matching bookmark.
- AC16: Given the fixture, When the client searches `read` with tag `work`, Then the response is 200 with exactly [C].
- AC17: Given the fixture, When the client searches `read` with `favorite=true`, Then the response is 200 with exactly [D].
- AC18: Given the fixture, When the client searches `read` with tag `reading` and `favorite=true`, Then the response is 200 with exactly [D]. When it searches `read` with tag `work` and `favorite=true`, Then the response is 200 with an empty list.
- AC19: Given the fixture, When the client searches a value that is 200 characters (code points) after trimming, Then the response is 200. When the value is 200 characters surrounded by spaces, Then the response is 200. When the value is 201 characters after trimming, Then the response is 400 with the `ValidationError` shape and a non-empty `fields.search` message (D20).
- AC20: Given any database, When the client sends the search parameter more than once or not as a plain string (for example `search[x]=a`), Then the response is 400 with the `ValidationError` shape and `fields.search` set.
- AC21: Given any database, When the client sends an invalid search (as in AC20) and an invalid `favorite` value in the same request, Then the response is 400 and both `fields.search` and `fields.favorite` are set.
- AC22: Given a database file created before this feature (with bookmarks, tags, and favorites), When the server starts and the client searches for a word in an existing title, Then the server starts without error and the response is 200 with the matching existing bookmarks.
- AC23: Given the fixture, When the client searches `https`, Then the response is 200 with [D, C, B, A] (the full stored URL is searched) (D21).

### UI: search box and states

- AC24: Given the home page has loaded, When the user looks at the "Saved" card, Then a search input (`type="search"`) with the accessible name "Search bookmarks" and the placeholder "Search titles, URLs and tags" is shown below the "Saved" header and above the tag filter indicator, inside a search landmark (`role="search"`). No "Clear search" button is shown while the input is empty.
- AC25: Given the first list request hasn't finished, or has failed, or there are no bookmarks, When the page renders, Then the search input is shown and enabled (D15).
- AC26: Given the list has loaded, When the user types `rea` one character at a time, each less than 300 ms apart, Then no list request is sent while typing, and exactly one list request with search `rea` is sent 300 ms after the last keystroke (D18).
- AC27: Given the user has typed `react` and less than 300 ms has passed, When the user presses Enter, Then a list request with search `react` is sent at once, and no second request for `react` is sent when the 300 ms pause ends. The page doesn't reload, and the "Add a bookmark" form isn't submitted (D18).
- AC28: Given the fixture is shown, When the search `react` has loaded, Then only A is shown, the "Saved" count shows 1, and the status text "1 result for “react”" is shown. With search `read`, Then D and C are shown in that order, the count shows 2, and the status text is "2 results for “read”".
- AC29: Given the user has typed a search and its request hasn't finished, When the page renders, Then "Loading bookmarks…" is shown in place of the list, the search input keeps its value and keyboard focus, and no result status text is shown.
- AC30: Given the search request fails (non-2xx or network error), When the page renders, Then the "Could not load bookmarks: ..." alert is shown, the search input keeps its value and focus, and "Clear search" is shown. When the user then edits the query, or clicks "Clear search", Then a new list request is sent and its result is shown.
- AC31: Given no bookmark matches `zzz`, When the search has loaded, Then "No bookmarks match “zzz”." and the muted hint "Try a different search, or clear it." are shown, the status text reads "No results for “zzz”", and no "Saved" count is shown.
- AC32: Given there are no bookmarks at all, When the user searches `zzz`, Then "No bookmarks match “zzz”." is shown and "No bookmarks yet." is not shown.
- AC33: Given the tag filter `work` and "Favorites only" are both on and no bookmark matches the search `zzz`, When the search has loaded, Then "No bookmarks match “zzz”." is shown, and none of "No bookmarks tagged “work”.", "No favorite bookmarks yet.", "No favorite bookmarks tagged “work”.", or "No bookmarks yet." is shown. The "Tag: work" indicator and the "Favorites only" button (`aria-pressed="true"`) stay visible.
- AC34: Given the search `react` is active, When the user clicks "Clear search", Then the input is emptied, a list request without a search (keeping any tag and favorites filters) is sent, the matching list is shown, the result status text is gone, "Clear search" is gone, and keyboard focus is on the search input.
- AC35: Given the search input has focus and contains `react`, When the user presses Escape, Then the result is the same as AC34, and focus stays on the search input. Given the input is empty, When the user presses Escape, Then no request is sent.
- AC36: Given the search `react` is active, When the user deletes all the text in the input, Then after the 300 ms pause a list request without a search is sent and the full list (for the other active filters) is shown.
- AC37: Given the list has loaded with no search, When the user types only spaces, Then no list request is sent and no result status text is shown.
- AC38: Given the search `react` has loaded, When the user adds a trailing space (`react `), Then no new list request is sent and the results stay shown.
- AC39: Given the user types `rea`, waits past the 300 ms pause, then types `ct`, and the response for `rea` arrives after the response for `react`, When both have arrived, Then only the results for `react` are shown and the status text refers to `react`.
- AC40: Given the search input is empty, When the user types or pastes 250 characters, Then the input holds at most 200 characters and no 400 error is shown (D20).
- AC41: Given the fixture is shown, When the user searches `100%`, Then the request sends the query percent-encoded and only C is shown. When the user searches `c++` with a bookmark titled "C++ tips" present, Then that bookmark is shown.
- AC42: Given the search `react` is active, When the user reloads the page, Then the search input is empty, no "Clear search" button is shown, and the full unfiltered list is shown.

### UI: accessibility

- AC43: Given the page has loaded, When the user moves through the page with Tab, Then the search input can be reached with the keyboard and comes after the "Favorites only" button and before the first control in the list. "Clear search", when shown, comes right after the input.
- AC44: Given a screen reader is running, When a search finishes loading, Then the result status text ("<n> result(s) for “<q>”" or "No results for “<q>”") is in a polite live region (`role="status"`) with the accessible name "Search results" (for example `aria-label="Search results"`) that stays mounted when it is empty, so the change is announced. The live region is separate from the existing "Tag: <tag>" status region, which has the accessible name "Tag filter" (D23), and doesn't contain the "Clear search" button. `getByRole("status", { name: "Search results" })` and `getByRole("status", { name: "Tag filter" })` each find exactly one element (D23).
- AC45: Given the user is typing in the search input, When results load, fail, or come back empty, Then keyboard focus stays in the search input and isn't moved to the heading or the list.
- AC46: Given the "Clear search" button is shown, When it is inspected, Then it is a `button` with the accessible name "Clear search".

### UI: search combined with the tag filter and "Favorites only"

- AC47: Given the search `read` is active and shows D and C, When the user clicks C's `work` tag, Then a list request with search `read` and tag `work` is sent, only C is shown, the search input still shows `read`, and the "Tag: work" indicator appears.
- AC48: Given the search `read` and the tag filter `work` are both active, When the user clicks "Clear filter", Then a list request with search `read` and no tag is sent, D and C are shown, and the search input still shows `read`.
- AC49: Given the search `read` is active, When the user clicks "Favorites only", Then a list request with search `read` and favorites only is sent, only D is shown, and the search input still shows `read`. When the user clicks "Favorites only" again, Then D and C are shown.
- AC50: Given the tag filter `work` is active, When the user searches `rust`, Then the request includes both the tag and the search, and only C is shown.
- AC51: Given the search `read` and the tag filter `work` are both active, When the user clicks "Clear search", Then the tag filter `work` stays and all bookmarks tagged `work` are shown.

### UI: changing bookmarks while searching

- AC52: Given the search `read` is active and "Favorites only" is off, When the user stars C and the mark succeeds, Then C stays in the results in the same position with `aria-pressed="true"`, and the search stays.
- AC53: Given the search `read` is active and only C matches, When the user deletes C, Then "No bookmarks match “read”." is shown, the search input still shows `read`, and "No bookmarks yet." isn't shown (D14).
- AC54: Given the search `read` is active, When the user creates a bookmark titled "Reading tips" (no tags), Then the search stays, the input still shows `read`, and the new bookmark appears at the top of the results (D22).
- AC55: Given the search `read` is active, When the user creates a bookmark titled "Tax forms" with no tags, Then the search is cleared (input empty, no "Clear search", no result status text), and the full list is shown with the new bookmark at the top (D22).
- AC56: Given the search `read`, the tag filter `work`, and "Favorites only" are all on, When the user creates a bookmark titled "Reading tips" with tags `work`, Then "Favorites only" turns off, the tag filter `work` stays, the search `read` stays, and the new bookmark appears at the top (D22).
- AC57: Given the search `read` and the tag filter `work` are both on, When the user creates a bookmark titled "Tax forms" with tags `home`, Then the search and the tag filter are both cleared and the full list is shown with the new bookmark at the top (D22).

### Backward compatibility

- AC58: Given no search is active, When the existing server tests, web unit tests, and the bookmark-tags and favorites E2E suites run, Then they pass with no behavior changes. This includes the existing empty states, loading and error texts, focus behaviour, and requests sent without a search parameter. The only permitted edits to existing tests are updating status-region locators to query by accessible name (for example `getByRole("status", { name: "Tag filter" })`) (D23).

## Decisions

User decisions, answered on 2026-11-12 (Q1–Q6), plus D23–D27 made by the user on 2026-11-12 after a
design review. The D-numbers are the ones used throughout this spec:

- D17: Search looks in the title, the URL, and the tags.
- D18: The search runs as the user types, 300 ms after the last keystroke, and right away on Enter.
- D19: The query is split on whitespace. Every word must appear somewhere (title, URL, or a tag), in any order.
- D20: The query is at most 200 characters (Unicode code points) after trimming. The API returns 400 with
  `fields.search` above that, and the UI stops input at 200.
- D21: The full URL is searched exactly as stored, including `https://` and `www.`.
- D22: When a bookmark is created while a search is active, the search stays if the new bookmark matches it
  (it appears at the top). Otherwise the search is cleared. The existing "Favorites only" and tag-filter rules
  still apply, so the new bookmark is always visible. See D25 for what "the active search" means, and D26
  for how the match is decided.
- D23: Named status regions. AC44 adds a second always-mounted `role="status"` region, and existing tests
  that look up an unnamed status region would match two. Both live regions therefore get accessible names:
  the existing tag-filter status is named "Tag filter" (`aria-label="Tag filter"`), and the search result
  status is named "Search results" (`aria-label="Search results"`). Existing tests must pass with no
  behavior changes. The only permitted edits to existing tests are updating status-region locators to
  query by name, for example `getByRole("status", { name: "Tag filter" })` (AC44, AC58).
- D24: Retry after failure (refines D12). After a failed list load, the next debounce firing, Enter,
  Escape, or "Clear search" sends a list request even if the trimmed query is unchanged.
- D25: Pending search on filter change or create. If the user clicks a tag, "Favorites only", or
  "Clear filter", or creates a bookmark, while the 300 ms pause is pending, the pending search is
  cancelled and the resulting request uses the current trimmed value in the search box. For D22,
  "the active search" means that current trimmed value.
- D26: Client-side match check for D22. Whether a newly created bookmark matches the search is decided
  in the browser using the same rules as the server (D17–D21), applied to the bookmark returned by the
  server. It is used only for the D22 keep/clear decision and never to filter the loaded list, which
  stays server-side (D6).
- D27: AC22 test data. AC22 is verified against a database file in the pre-search (v0.4.0) schema
  containing bookmarks, tags, and a favorite. No migration is needed.

PM defaults, accepted as written by the user on 2026-11-12 (Q7):

- D1 (PM default): Trimming, and treating an empty or whitespace-only query as "no search", work the same as the
  tag filter (`tag` is trimmed, and empty means no filter).
- D2 (PM default): Matching ignores case for ASCII letters only, matching D18 in specs/bookmark-tags.md.
  Tests use ASCII letters for case checks.
- D3 (PM default): Substring matching everywhere, including inside tags (AC7).
- D4 (PM default): All characters are matched literally. No wildcards or operators (AC12–AC14).
- D5 (PM default): Length is counted in Unicode code points after trimming, the same as title and tags.
- D6 (PM default): Search runs on the server, like the tag filter (D8 in specs/bookmark-tags.md) and favorites (D4 in specs/favorites.md).
  Results must be correct for any number of bookmarks. The client-side match check in D26 is used only for
  the D22 keep/clear decision after a create, never to filter the list.
- D7 (PM default): Search combines with the tag filter and "Favorites only" using AND, and each has its own
  clear control. This matches D5 in specs/favorites.md.
- D8 (PM default): The order stays newest first. There's no relevance ranking, matching D6 in specs/favorites.md.
- D9 (PM default): Matches aren't highlighted.
- D10 (PM default): The search isn't kept in the page URL or across reloads, matching D9 in specs/bookmark-tags.md and favorites.
- D11 (PM default): The search box is in the "Saved" card, between the header and the tag indicator. There's
  no global keyboard shortcut.
- D12 (PM default): A request is sent only when the trimmed query changes. Pressing Enter sends it at once
  and cancels the pending pause. After a failed list load, see D24 (a request is sent even if the trimmed
  query is unchanged).
- D13 (PM default): When a search is active and nothing matches, the search empty state replaces all
  other empty states, because the search box is the control the user just changed.
- D14 (PM default): Deleting the last match keeps the search and shows the search empty state. This matches
  D15 in specs/bookmark-tags.md and D10 in specs/favorites.md.
- D15 (PM default): The search box is always shown and enabled (loading, error, empty list), matching
  D13 in specs/favorites.md. While a search is loading or has failed, the list area uses the same
  "Loading bookmarks…" text and "Could not load bookmarks: ..." alert as other loads (D22 in
  specs/bookmark-tags.md). Focus stays in the search input. Clearing the search moves focus to the
  input, because the "Clear search" button is removed. This follows the focus pattern in
  tasks/ui-decisions.md (focus moves to an element that is still rendered) without a new helper.
- D16 (PM default): UI copy:
  - Search input accessible name: "Search bookmarks". Placeholder: "Search titles, URLs and tags"
  - Clear button: "Clear search"
  - Result status: "1 result for “<q>”", "<n> results for “<q>”", "No results for “<q>”" (`<q>` is the trimmed query)
  - Search empty state: "No bookmarks match “<q>”." with the muted hint "Try a different search, or clear it."
  - A failed search uses the existing "Could not load bookmarks: <message>" alert.
  - Status region accessible names (D23): "Search results" for the search result status, "Tag filter" for the tag-filter status.

## Open questions

None. The user answered all seven on 2026-11-12, choosing the recommended option each time:

- Q1: Which fields does search look in? Answer: (a) title, URL, and tags. Recorded as D17.
- Q2: When does the search run? Answer: (a) as the user types, 300 ms after the last keystroke, and right away on Enter. Recorded as D18.
- Q3: How are multi-word queries matched? Answer: (a) split on whitespace, and every word must appear somewhere, in any order. Recorded as D19.
- Q4: What is the maximum query length, and what happens above it? Answer: (a) 200 characters after trimming. The API returns 400 with `fields.search` above that, and the UI stops input at 200. Recorded as D20.
- Q5: For URLs, what text is searched? Answer: (a) the full URL exactly as stored. Recorded as D21.
- Q6: What happens to an active search when the user creates a bookmark? Answer: (a) it stays if the new bookmark matches. Otherwise it's cleared, and the existing rules still apply. Recorded as D22.
- Q7: Are the proposed PM defaults D1–D16 accepted? Answer: (a) accepted as written.

Design review follow-ups (named status regions, retry after failure, pending search on filter change
or create, client-side match check, AC22 test data) were decided by the user on 2026-11-12 and are
recorded as D23–D27.
