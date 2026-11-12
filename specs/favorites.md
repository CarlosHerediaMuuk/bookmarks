# Favorite bookmarks

Status: Approved. Contract and tasks written (contracts/openapi.yaml v0.4.0, tasks/007–012).
Related contract: contracts/openapi.yaml v0.4.0 (`PATCH /bookmarks/{id}` to mark and unmark a favorite, `GET /bookmarks?favorite=true` for the favorites-only view, combined with the optional `tag`; `POST /bookmarks` and `DELETE /bookmarks/{id}` are also involved).

The user's request was "define a feature for favorites bookmarks". Apart from the four questions
the user answered (see Open questions), every decision is a PM default that the user can change.
All are listed under Decisions.

## Problem

The app keeps one shared list of bookmarks (no users, no login), ordered newest first, which
can be narrowed by one tag. Some links are used far more often than others. Right now those
links are buried among everything else, and the only way to group them is to invent a tag for
them. Favorites let people star the bookmarks that matter most, see at a glance which
ones are starred, and show only those.

## User stories

- US1: As someone browsing the list, I want to mark a bookmark as a favorite, so I can find it again quickly.
- US2: As someone browsing the list, I want to unmark a favorite, so the favorites stay relevant.
- US3: As someone browsing the list, I want to see which bookmarks are favorites, so I know what has been starred.
- US4: As someone browsing the list, I want to show only favorites, and then go back to the full list.
- US5: As someone filtering by tag, I want to see only the favorites with that tag.

## Scope

- Each bookmark is either a favorite or not. New bookmarks are not favorites (D1). Bookmarks that existed before this feature are not favorites.
- A bookmark is marked or unmarked only from the "Saved" list, using a star button on each bookmark (D1, D2). The "Add a bookmark" form and `POST /bookmarks` don't change.
- Marking and unmarking set a value, they don't flip it (D3). Marking a bookmark that is already a favorite succeeds and leaves it as a favorite. The same goes for unmarking a bookmark that isn't one.
- Marking or unmarking changes only the bookmark's favorite state. Its id, url, title, tags, and createdAt stay the same.
- Every bookmark returned by the API includes its favorite state: by `GET /bookmarks` (filtered or not), by `POST /bookmarks`, and by the new mark/unmark operation.
- The list can be narrowed to favorites only. As with the tag filter, filtering happens on the server (D4). It combines with the tag filter using AND (D5).
- Ordering doesn't change: newest first (createdAt descending, ties broken by id descending), with or without either filter (D6). Marking a bookmark doesn't move it.
- The "Saved" count shows the number of bookmarks in the current list, so with a filter it counts only the matches. This is the same as tag filtering, D10 in specs/bookmark-tags.md.
- Deleting a bookmark also deletes its favorite state. Deleting a favorite works the same as deleting any other bookmark: the same confirmation and no extra warning.
- The UI updates a bookmark's star only after the server confirms the change (D7).

The exact API shape is the architect's call and goes in contracts/openapi.yaml. That covers
how a bookmark is marked and unmarked (for example a new endpoint, or the first
update operation on a bookmark), the field name for the favorite state (written as "favorite"
below), how the list is narrowed to favorites, and the error shapes for bad input. This spec
describes behaviour only. Error responses must use the existing `ValidationError` shape.

## Non-goals

- Marking a bookmark as a favorite when it is created (D1).
- Editing a bookmark's URL, title, or tags.
- Sorting or pinning favorites to the top of the full list (D6).
- Ranking, reordering, or grouping favorites, or having more than one level of favorite (no ratings or priority).
- Keeping the favorites view in the page URL or across reloads. It is lost on reload, like the tag filter (D9).
- Per-user favorites, accounts, or "who starred this". Favorites are shared, like the list itself.
- Live updates between open tabs. Another tab sees changes only after it reloads.
- Marking or unmarking several bookmarks at once.
- A limit on how many bookmarks can be favorites.
- Undoing a mark or unmark, other than clicking the star again.

## Edge cases

- Bookmarks that existed before this feature load without errors, and none of them is a favorite.
- Marking a bookmark that is already a favorite, or unmarking one that isn't, succeeds and changes nothing (D3).
- Marking or unmarking a bookmark id that doesn't exist (for example, deleted in another tab) returns 404 and changes nothing. The UI removes that bookmark from the list, the same way delete handles a 404 today (D8).
- Marking or unmarking with an id that isn't a positive integer returns 400 with `fields.id`, as `DELETE /bookmarks/{id}` does.
- If the chosen API shape sends the favorite state as a value, anything that isn't a boolean is rejected with a 400 and changes nothing. That includes `"true"`, `1`, `null`, and a missing value.
- Double clicks: a bookmark's star button is disabled while its request is in flight, so only one request is sent per click (D7).
- Unmarking a bookmark while "Favorites only" is on removes it from the list once the server confirms. If it was the last one, the favorites empty state shows and the view stays on (D10).
- Deleting the last favorite while "Favorites only" is on: the favorites empty state shows and the view stays on (D10).
- When the tag filter and "Favorites only" are both on and nothing matches, the combined empty state shows (D12).
- Creating a bookmark while "Favorites only" is on always turns the view off, because a new bookmark is never a favorite (D1, D11). The existing tag-filter rule (D11 in specs/bookmark-tags.md) then decides whether the tag filter stays.
- Deleting a favorite and saving the same URL again creates a new bookmark, which is not a favorite.
- Favorites and tags are independent. Marking a bookmark doesn't add a tag, and there is no reserved "favorite" tag. A bookmark tagged `favorite` is not a favorite unless it is starred (D15).

## Acceptance criteria

### API

- AC1: Given an empty database, When the client calls `POST /bookmarks` with a valid url and title, Then the response is 201 and the created bookmark is not a favorite. `GET /bookmarks` returns it as not a favorite.
- AC2: Given a database file created before this feature, with bookmarks but no favorite storage, When the server starts, Then it starts without error and `GET /bookmarks` returns the existing bookmarks, each marked as not a favorite and with its tags unchanged.
- AC3: Given bookmark A, which is not a favorite and has tags `["work"]`, When the client marks A as a favorite, Then the response is successful and says A is a favorite. `GET /bookmarks` returns A as a favorite with the same id, url, title, tags, and createdAt as before.
- AC4: Given bookmark A is a favorite, When the client unmarks A, Then the response is successful and says A is not a favorite. `GET /bookmarks` returns A as not a favorite.
- AC5: Given bookmark A is a favorite, When the client marks A as a favorite again, Then the response is successful and A is still a favorite. Given bookmark B is not a favorite, When the client unmarks B, Then the response is successful and B is still not a favorite.
- AC6: Given bookmarks A (oldest), B, and C (newest), none of them favorites, When the client marks A as a favorite and then lists bookmarks with no filter, Then the response is 200 with [C, B, A] in that order, and only A is a favorite.
- AC7: Given no bookmark has id 999, When the client marks or unmarks id 999, Then the response is 404 with the `ValidationError` shape and empty `fields`, and `GET /bookmarks` is unchanged.
- AC8: Given any database, When the client marks or unmarks ids `0`, `-1`, or `abc`, Then each response is 400 with the `ValidationError` shape and `fields.id` set.
- AC9: Given bookmark A is not a favorite, and the chosen API shape sends the favorite state as a value, When the client sends `"true"`, `1`, `null`, or no value, Then each response is 400 with the `ValidationError` shape and a non-empty field message, and A is still not a favorite.
- AC10: Given bookmarks A (favorite, oldest), B (not a favorite), and C (favorite, newest), When the client lists favorites only, Then the response is 200 with exactly [C, A] in that order, each marked as a favorite and with all its tags.
- AC11: Given bookmarks exist and none is a favorite, When the client lists favorites only, Then the response is 200 with an empty list.
- AC12: Given bookmarks A (favorite, tags `["work"]`, oldest), B (not a favorite, tags `["work"]`), C (favorite, tags `["home"]`), and D (favorite, tags `["Work"]`, newest), When the client lists favorites only filtered by tag `work`, Then the response is 200 with exactly [D, A] in that order.
- AC13: Given the bookmarks from AC12, When the client lists favorites only filtered by tag `nope`, Then the response is 200 with an empty list.
- AC14: Given the bookmarks from AC12, When the client lists bookmarks filtered by tag `work` without favorites only, Then the response is 200 with [D, B, A], each with its correct favorite state.
- AC15: Given bookmark A is a favorite, When the client deletes A with `DELETE /bookmarks/{id}` and then lists favorites only, Then the delete returns 204 and A isn't in the list. When the client then creates a bookmark with A's url and title, Then the new bookmark is not a favorite.

### UI: "Saved" list, star button

- AC16: Given bookmarks exist, When the list has loaded, Then each bookmark has a star button with the accessible name "Favorite <title>". `aria-pressed` is `"true"` for favorites and `"false"` for the others, and the tooltip (`title`) is "Remove from favorites" for favorites and "Add to favorites" for the others. Favorites show a filled star and the others an outline star.
- AC17: Given bookmark A is not a favorite and is shown second in the list, When the user clicks A's star button, Then one mark request is sent for A. After it succeeds, A's star button has `aria-pressed="true"`, A is still second in the list, and the "Saved" count is unchanged.
- AC18: Given bookmark A is a favorite and "Favorites only" is off, When the user clicks A's star button, Then one unmark request is sent for A. After it succeeds, A's star button has `aria-pressed="false"` and A stays in the same position in the list.
- AC19: Given the user has clicked A's star button and the request has not finished, When the page renders, Then A's star button is disabled and its `aria-pressed` still shows the previous state, while other bookmarks' star buttons stay enabled.
- AC20: Given the mark or unmark request fails with a non-404 error or a network error, When the user clicks A's star button, Then the alert "Could not update favorite: ..." is shown, A's star button keeps its previous `aria-pressed` value, and the button is enabled again.
- AC21: Given A's star request returns 404, When the user clicks A's star button, Then A is removed from the list, the "Saved" count goes down by one, and no "Could not update favorite" alert is shown.
- AC22: Given the user marked A as a favorite, When the page is reloaded, Then A's star button has `aria-pressed="true"`.
- AC23: Given the first list request has not finished yet, When the page renders, Then "Loading bookmarks…" is shown, no star buttons are shown, and the "Favorites only" button is shown with `aria-pressed="false"`.
- AC24: Given `GET /bookmarks` fails on page load, When the page renders, Then the "Could not load bookmarks: ..." alert is shown, no star buttons are shown, and the "Favorites only" button is shown with `aria-pressed="false"`.
- AC25: Given there are no bookmarks, When the list has loaded, Then "No bookmarks yet." is shown and the "Favorites only" button is shown with `aria-pressed="false"`.

### UI: "Saved" list, "Favorites only" view

- AC26: Given bookmarks A (favorite, oldest), B (not a favorite), and C (favorite, newest) are shown, When the user clicks the "Favorites only" button in the "Saved" header, Then it has `aria-pressed="true"`, a favorites-only list request is sent, only C and A are shown in that order, and the "Saved" count shows 2.
- AC27: Given "Favorites only" is on with no tag filter, When the user clicks "Favorites only" again, Then it has `aria-pressed="false"`, an unfiltered list request is sent, all bookmarks are shown, and the count shows the total.
- AC28: Given the user has clicked "Favorites only" and the request has not finished, When the page renders, Then "Loading bookmarks…" is shown in place of the list and the "Favorites only" button has `aria-pressed="true"`.
- AC29: Given the user has clicked "Favorites only" and the request fails, When the page renders, Then the "Could not load bookmarks: ..." alert is shown and the "Favorites only" button keeps `aria-pressed="true"`. Clicking it again requests and shows the full list.
- AC30: Given no bookmark is a favorite, When the user turns on "Favorites only", Then "No favorite bookmarks yet." and the muted hint "Star a bookmark to see it here." are shown, and "No bookmarks yet." is not shown.
- AC31: Given "Favorites only" is on and shows favorites A and C, When the user clicks C's star button and the unmark succeeds, Then C is removed from the list and the count shows 1. When the user then unmarks A, Then "No favorite bookmarks yet." is shown and "Favorites only" stays on.
- AC32: Given "Favorites only" is on and exactly one favorite is shown, When the user deletes it, Then "No favorite bookmarks yet." is shown and "Favorites only" stays on.
- AC33: Given "Favorites only" is on, When the user reloads the page, Then "Favorites only" has `aria-pressed="false"` and the full list is shown.

### UI: favorites combined with the tag filter

- AC34: Given the tag filter `work` is active, When the user clicks "Favorites only", Then a list request for favorites only with tag `work` is sent, only favorites tagged `work` (any case) are shown newest first, the "Tag: work" indicator and "Clear filter" stay, and the count shows the number of matches.
- AC35: Given "Favorites only" is on, When the user clicks the `work` tag on a bookmark shown, Then "Favorites only" stays on, the "Tag: work" indicator appears, and only favorites tagged `work` are shown.
- AC36: Given "Favorites only" and the tag filter `work` are both on and no favorite has that tag, When the list has loaded, Then "No favorite bookmarks tagged “work”." is shown with the "Clear filter" button, and neither "No bookmarks tagged “work”." nor "No favorite bookmarks yet." is shown.
- AC37: Given "Favorites only" and the tag filter `work` are both on, When the user clicks "Clear filter", Then the tag filter is removed, "Favorites only" stays on, and all favorites are shown.

### UI: creating a bookmark while filters are on

- AC38: Given the home page has loaded, When the user looks at the "Add a bookmark" form, Then it has no favorite control. After the user saves a bookmark, its star button has `aria-pressed="false"`.
- AC39: Given "Favorites only" is off and no tag filter is active, When the user creates a bookmark, Then it appears at the top of the list as not a favorite. This is today's behaviour.
- AC40: Given "Favorites only" is on and no tag filter is active, When the user creates a bookmark, Then "Favorites only" turns off (`aria-pressed="false"`) and the full list is shown with the new bookmark at the top.
- AC41: Given "Favorites only" and the tag filter `work` are both on, When the user creates a bookmark with tags `Work, news`, Then "Favorites only" turns off, the "Tag: work" filter stays, and the new bookmark appears at the top of the list of bookmarks tagged `work`.
- AC42: Given "Favorites only" and the tag filter `work` are both on, When the user creates a bookmark with tags `home` or no tags, Then "Favorites only" turns off, the tag filter clears, and the full list is shown with the new bookmark at the top.

## Open questions

None. All four were answered by the user on 2026-11-12 (see D1, D5, D6, D11).

## Decisions

User decisions, answered on 2026-11-12. The D-numbers are the ones used throughout this spec:

- D1: A bookmark can be marked as a favorite only from the list, after it's created. New bookmarks are never favorites, and the "Add a bookmark" form and `POST /bookmarks` don't change.
- D5: "Favorites only" combines with the tag filter using AND. When both are on, the list shows bookmarks that are favorites and have the tag. Each has its own control: the "Favorites only" button turns off only the favorites view, and "Clear filter" clears only the tag.
- D6: Ordering stays newest first everywhere (createdAt descending, ties broken by id descending), with or without either filter. Favorites aren't pinned or sorted first, and marking a bookmark doesn't move it.
- D11: Creating a bookmark while "Favorites only" is on turns that view off, because the new bookmark isn't a favorite. The existing tag-filter rule (D11 in specs/bookmark-tags.md) then decides whether the tag filter stays.

PM defaults, chosen for gaps the user didn't cover. Each is open to change:

- D2 (PM default): Each bookmark row has a star toggle button, placed just before the delete button.
- D3 (PM default): Marking and unmarking set a value rather than flip it, so repeated or concurrent requests from two tabs give a predictable result.
- D4 (PM default): The list is narrowed to favorites on the server, the same way as the tag filter (D8 in specs/bookmark-tags.md). The contract shape is the architect's call.
- D7 (PM default): The star changes only after the server confirms (no optimistic update). While the request is in flight, that bookmark's star button is disabled. On failure, the star keeps its previous state and an alert is shown.
- D8 (PM default): A 404 from mark or unmark means the bookmark is gone, so it's removed from the list without an error. This matches how delete handles a 404 today.
- D9 (PM default): The favorites view isn't kept in the page URL or across reloads, like the tag filter.
- D10 (PM default): Removing the last bookmark from the favorites view (by unmarking or deleting it) doesn't turn the view off. The favorites empty state is shown. This matches D15 in specs/bookmark-tags.md.
- D12 (PM default): UI copy:
  - Star button accessible name: "Favorite <title>", with `aria-pressed` showing the state
  - Star button tooltip: "Add to favorites" / "Remove from favorites"
  - View toggle button: "Favorites only", with `aria-pressed` showing the state, in the "Saved" header next to the count
  - Favorites empty state: "No favorite bookmarks yet." with the muted hint "Star a bookmark to see it here."
  - Combined empty state: "No favorite bookmarks tagged “<tag>”."
  - Star error alert: "Could not update favorite: <message>"
- D13 (PM default): The "Favorites only" button is always shown in the "Saved" header, including while loading, after a load error, and when the list is empty. That way the view can always be turned off, and the button doesn't move around.
- D14 (PM default): While the favorites view is loading or has failed, the list area uses the same "Loading bookmarks…" text and "Could not load bookmarks: ..." alert as the first page load. This matches D22 in specs/bookmark-tags.md.
- D15 (PM default): Favorites and tags are independent. There's no reserved "favorite" tag.
