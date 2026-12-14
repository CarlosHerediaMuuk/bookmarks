# 019-bug-web-match-search-url-fragment
Owner: frontend-dev
Inputs: specs/search.md (D21, D22), web/src/search.ts:20, server/src/bookmarks.ts:74-77
Covers: AC23, AC54
Do: matchesSearch must fold and match the full stored url including the `#fragment` (use `foldAscii(bookmark.url)`, drop `.split("#")[0]`), same as the server. Then remove `it.fails` from the "R1" test in web/src/search.test.ts.
Done when: npm run test:web passes with the R1 test as a normal `it`
Out of scope: server changes, contract changes
If blocked: write to tasks/blocked.md and stop
