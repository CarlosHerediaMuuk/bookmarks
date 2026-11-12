# Bookmark tags

Status: Implemented (tasks 001–006).
Related contract: contracts/openapi.yaml v0.3.0 added tags (`GET /bookmarks?tag=`, `POST /bookmarks` tags, `Bookmark.tags`); current version v0.4.0.

## Problem

The app keeps one shared list of bookmarks (no users, no login). The list is ordered
newest first and can't be grouped or narrowed. As it grows, people can't find related
links (for example, everything about "recipes") without scrolling through all of them.
Tags let people label bookmarks when they save them, then show only the bookmarks with
a given label.

## User stories

- US1: As someone saving a link, I want to give it one or more tags, so I can group it with related links.
- US2: As someone browsing the list, I want to see each bookmark's tags, so I know how it is labelled.
- US3: As someone browsing the list, I want to click a tag to see only the bookmarks with that tag.
- US4: As someone filtering, I want to clear the filter, so I can go back to the full list.

## Scope

- A bookmark has 0 to 10 tags. Bookmarks that existed before this feature have no tags.
- Tags are set only when a bookmark is created, through the "Add a bookmark" form and `POST /bookmarks`.
- The server normalizes and validates tags (D2 to D5). Validation failures use the existing
  `ValidationError` shape with the message under `fields.tags`. On failure, no bookmark is created.
- Every bookmark returned by `GET /bookmarks` and `POST /bookmarks` includes its tags.
- The "Saved" list shows each bookmark's tags. Each tag can be clicked to filter by it.
- The list can be filtered by one tag at a time. Filtering happens on the server, and
  clearing the filter brings back the full list.
- Ordering doesn't change: newest first (createdAt descending, ties broken by id descending),
  with or without a filter.
- Deleting a bookmark also deletes its tags.

The exact API shape is the architect's call and goes in contracts/openapi.yaml. That
covers the request/response field name for tags (written as "tags" below), the filter
query parameter, and the Bookmark schema change. This spec describes behaviour only.

## Non-goals

- Adding, removing, or editing tags on an existing bookmark. Tags are set at creation only.
- Editing a bookmark's URL or title.
- Filtering by more than one tag at once.
- Keeping the active filter in the page URL (it is lost on reload).
- Tag autocomplete or suggestions.
- A separate list or dropdown of all tags, or a `GET /tags` endpoint (D12).
- Renaming, merging, or deleting a tag across all bookmarks.
- Tag colours, icons, descriptions, or nesting.
- Users, accounts, or per-user tags.
- Full-text search and pagination.

## Edge cases

- Creating a bookmark with no tags (field missing, empty list, or empty text field) works exactly as it does today.
- Leading and trailing whitespace around a tag is trimmed (`" work "` becomes `work`).
- Blank tags are dropped silently, whether they are empty or whitespace-only. In the UI that includes `"work,,reading,"` and `" , "`.
- Duplicates on one bookmark, in any letter case, are merged silently and the first spelling is kept (`["Work", "work"]` becomes `["Work"]`).
- Limits apply after normalization (D13). For example, 12 entries that collapse to 10 distinct non-blank tags are accepted.
- A tag of exactly 30 characters is accepted and 31 is rejected. Characters are counted as Unicode code points, the same way as title.
- A tag containing a comma, sent directly to the API, is rejected. The UI can't produce one because it splits on commas.
- Spaces inside a tag (`"machine learning"`), `#`, emoji, and other Unicode characters are allowed.
- Tags sent with the wrong type are rejected: a string instead of a list, a list containing non-strings, or null.
- Filtering by a tag no bookmark has returns an empty list.
- Filtering ignores case: filtering by `work` matches bookmarks tagged `Work` (D10).
- Deleting a bookmark while a filter is active removes it from the filtered list. If it was the last match, the filtered empty state shows and the filter stays (D15).
- Creating a bookmark while a filter is active:
  - If the new bookmark has the filter tag (any case), it appears at the top of the filtered list.
  - Otherwise the filter clears and the full list is shown.
- Existing database files from before this feature load without errors, and their bookmarks have no tags.

## Acceptance criteria

### API

- AC1: Given an empty database, When the client calls `POST /bookmarks` with a valid url and title and no tags field, Then the response is 201 and the created bookmark has an empty tag list.
- AC2: Given an empty database, When the client calls `POST /bookmarks` with a valid url, title, and tags `["work", "reading"]`, Then the response is 201 and the created bookmark's tags are exactly `["work", "reading"]`, in that order.
- AC3: Given a bookmark was created with tags `["work", "reading"]`, When the client calls `GET /bookmarks`, Then that bookmark is returned with tags exactly `["work", "reading"]`.
- AC4: Given an empty database, When the client calls `POST /bookmarks` with tags `[" work ", "  reading"]`, Then the response is 201 and the tags are `["work", "reading"]`.
- AC5: Given an empty database, When the client calls `POST /bookmarks` with tags `["work", "", "   "]`, Then the response is 201 and the tags are `["work"]`.
- AC6: Given an empty database, When the client calls `POST /bookmarks` with tags `["", "  "]`, Then the response is 201 and the tags are `[]`.
- AC7: Given an empty database, When the client calls `POST /bookmarks` with tags `["Work", "work", "WORK", "home"]`, Then the response is 201 and the tags are `["Work", "home"]`.
- AC8: Given an empty database, When the client calls `POST /bookmarks` with 11 distinct non-blank tags, Then the response is 400 with the `ValidationError` shape, `fields.tags` is a non-empty string, and `GET /bookmarks` returns an empty list.
- AC9: Given an empty database, When the client calls `POST /bookmarks` with 10 distinct tags plus 1 blank tag and 1 case-duplicate (12 entries), Then the response is 201 and the bookmark has 10 tags.
- AC10: Given an empty database, When the client calls `POST /bookmarks` with one tag of 30 characters (after trimming), Then the response is 201. When it is called with one tag of 31 characters, Then the response is 400 with `fields.tags` set and no bookmark is created.
- AC11: Given an empty database, When the client calls `POST /bookmarks` with a tag made of 30 emoji (each one code point) surrounded by spaces, Then the response is 201 and the tag is stored without the spaces.
- AC12: Given an empty database, When the client calls `POST /bookmarks` with tags `["a,b"]`, Then the response is 400 with `fields.tags` set and no bookmark is created.
- AC13: Given an empty database, When the client calls `POST /bookmarks` with tags `["machine learning", "#c++", "café"]`, Then the response is 201 and the tags are returned exactly as sent.
- AC14: Given an empty database, When the client calls `POST /bookmarks` with tags `"work"` (a string), `[1, 2]`, or `null`, Then each response is 400 with `fields.tags` set and no bookmark is created.
- AC15: Given an empty database, When the client calls `POST /bookmarks` with an invalid url and tags `["a,b"]`, Then the response is 400 and both `fields.url` and `fields.tags` are set.
- AC16: Given bookmarks A (tags `["work"]`, oldest), B (tags `["home"]`), and C (tags `["Work", "home"]`, newest), When the client lists bookmarks filtered by tag `work`, Then the response is 200 with exactly [C, A] in that order.
- AC17: Given the bookmarks from AC16, When the client lists bookmarks filtered by tag `WORK`, Then the response is 200 with exactly [C, A].
- AC18: Given the bookmarks from AC16, When the client lists bookmarks filtered by tag `nope`, Then the response is 200 with an empty list.
- AC19: Given the bookmarks from AC16, When the client lists bookmarks with no filter, Then the response is 200 with [C, B, A], each with its tags.
- AC20: Given a bookmark with tags `["work"]` is the only one tagged `work`, When the client deletes it with `DELETE /bookmarks/{id}` and then lists bookmarks filtered by `work`, Then the delete returns 204 and the filtered list is empty.
- AC21: Given a database file created before this feature, with bookmarks but no tag storage, When the server starts, Then it starts without error and `GET /bookmarks` returns the existing bookmarks, each with an empty tag list.

### UI: "Add a bookmark" form

- AC22: Given the home page has loaded, When the user looks at the "Add a bookmark" form, Then there is a text input labelled "Tags", with the hint "Separate tags with commas", next to the URL and Title inputs.
- AC23: Given the user enters a valid URL, a title, and tags `work, reading`, When they submit the form, Then the request sends tags `work` and `reading`, the new bookmark appears at the top of the "Saved" list showing `work` and `reading`, and the URL, Title, and Tags inputs are cleared.
- AC24: Given the user enters a valid URL, a title, and tags `work,, reading ,`, When they submit the form, Then the saved bookmark shows exactly the tags `work` and `reading`.
- AC25: Given the user enters a valid URL and title and leaves Tags empty, When they submit the form, Then the bookmark is saved and shown with no tags.
- AC26: Given the server responds 400 with `fields.tags` set, When the user submits the form, Then the message is shown under the Tags input, the input has `aria-invalid="true"` and an `aria-describedby` that points at the message, and the URL, Title, and Tags values are kept.
- AC27: Given the form is submitting, When the request is in flight, Then the "Save bookmark" button is disabled.
- AC28: Given the server responds with a non-400 error or the network request fails, When the user submits the form, Then the "Error: ..." alert banner is shown and the URL, Title, and Tags values are kept.

### UI: "Saved" list, unfiltered

- AC29: Given bookmarks with tags exist, When the list has loaded, Then each bookmark shows its tags in the order stored, each as a button with the accessible name "Filter by tag <tag>". A bookmark with no tags shows no tag buttons.
- AC30: Given the first list request has not finished yet, When the page renders, Then "Loading bookmarks…" is shown and no tag buttons or filter indicator are shown.
- AC31: Given `GET /bookmarks` fails on page load, When the page renders, Then the "Could not load bookmarks: ..." alert is shown and no filter indicator is shown.
- AC32: Given there are no bookmarks, When the list has loaded, Then "No bookmarks yet." is shown and no filter indicator is shown.
- AC33: Given bookmarks exist but none has tags, When the list has loaded, Then all bookmarks are shown with no tag buttons and no filter indicator.

### UI: "Saved" list, filtered

- AC34: Given bookmarks A (`work`, oldest), B (`home`), and C (`Work`, `home`, newest) are shown, When the user clicks A's `work` tag, Then a filtered list request is sent for tag `work`, only C and A are shown in that order, and a filter indicator reads "Tag: work" with a "Clear filter" button.
- AC35: Given the filter `work` is active and shows 2 of 3 bookmarks, When the user looks at the count next to "Saved", Then it shows 2.
- AC36: Given the user has clicked a tag and the filtered request has not finished, When the page renders, Then "Loading bookmarks…" is shown in place of the list and the filter indicator shows the selected tag.
- AC37: Given the user has clicked a tag and the filtered request fails, When the page renders, Then the "Could not load bookmarks: ..." alert is shown, the filter indicator with "Clear filter" stays visible, and clicking "Clear filter" requests and shows the full list.
- AC38: Given the filter `work` is active, When the user clicks "Clear filter", Then an unfiltered list request is sent, all bookmarks are shown, the filter indicator is gone, and the count shows the total.
- AC39: Given the filter `work` is active, When the user clicks the `home` tag on a bookmark shown, Then the filter switches to `home` and only bookmarks tagged `home` are shown.
- AC40: Given the filter `work` is active and exactly one bookmark matches, When the user deletes that bookmark, Then the filter stays, the message "No bookmarks tagged “work”." is shown with the "Clear filter" button, and "No bookmarks yet." is not shown.
- AC41: Given the filter `work` is active, When the user creates a bookmark with tags `Work, news`, Then the filter stays active and the new bookmark appears at the top of the filtered list.
- AC42: Given the filter `work` is active, When the user creates a bookmark with tags `home` or no tags, Then the filter clears, the filter indicator is gone, and the full list, including the new bookmark at the top, is shown.
- AC43: Given the filter `work` is active, When the user reloads the page, Then the full, unfiltered list is shown.

## Decisions

User decisions, answered on 2026-10-31:

- D1: Tags are set only when a bookmark is created. Editing tags on existing bookmarks is out of scope.
- D2: Tags are trimmed, and blank tags are dropped silently.
- D3: Tags are case-insensitive, so `Work` and `work` are the same tag. The first spelling is kept, and duplicates on one bookmark are merged silently (not an error).
- D4: A bookmark has at most 10 tags, and each tag is at most 30 characters after trimming. Going over either limit returns 400 with `fields.tags`, and nothing is created.
- D5: Commas aren't allowed in a tag because they are the separator. All other characters are allowed.
- D6: Tags are entered in a single comma-separated text field. Tags shown on a bookmark are clickable and set the filter. There is no autocomplete.
- D7: The list is filtered by one tag at a time, and clearing the filter restores the full list.
- D8: Filtering is done on the server. The contract shape is the architect's call.
- D9: The filter isn't kept in the page URL.
- D10: While filtered, the "Saved" count shows only the matching bookmarks.
- D11: If a filter is active and a newly created bookmark doesn't have that tag, the filter clears and the full list is shown.

PM defaults, chosen for gaps the user didn't cover. Each is open to change:

- D12 (PM default): There is no separate tag picker. The only way to set the filter is to click a tag on a bookmark, so there's no `GET /tags` endpoint and no "all tags" list.
- D13 (PM default): The 10-tag limit is checked after trimming, dropping blanks, and merging duplicates (AC9).
- D14 (PM default): "First spelling is kept" applies within one bookmark. Each bookmark keeps the spelling it was created with; tags aren't unified across bookmarks. Filtering matches tags in any case (AC17), and the filter indicator shows the spelling of the tag that was clicked.
- D15 (PM default): If the last bookmark matching the active filter is deleted, the filter stays and a filtered empty state is shown (AC40). It doesn't clear automatically.
- D16 (PM default): A bookmark's tags are shown in the order entered, after merging duplicates.
- D17 (PM default): Tag length is counted in Unicode code points, matching how title length is counted today.
- D18 (PM default): Case-insensitive matching must work for ASCII letters. Case folding for non-ASCII letters (e.g. `É`/`é`) isn't required, and tests use ASCII only.
- D19 (PM default): A tag containing a comma, sent directly to the API, gets a 400 rather than being split by the server.
- D20 (PM default): The UI does no client-side tag validation beyond splitting on commas. The server's `fields.tags` message is shown as-is.
- D21 (PM default): UI copy:
  - Tags input label: "Tags"
  - Tags input hint: "Separate tags with commas"
  - Filter indicator: "Tag: <tag>"
  - Clear button: "Clear filter"
  - Filtered empty state: "No bookmarks tagged “<tag>”."
  - Tag button accessible name: "Filter by tag <tag>"
- D22 (PM default): While a filter request is loading or has failed, the list area uses the same "Loading bookmarks…" text and "Could not load bookmarks: ..." alert as the first page load.
