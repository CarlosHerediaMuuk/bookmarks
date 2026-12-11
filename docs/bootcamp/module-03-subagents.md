# Module 03 — Subagents: practical case

## Goal
Find a defect with one specialized subagent (`code-reviewer`), then hand the
finding to a second one (`test-engineer`) that turns it into a regression test.
The main session only orchestrates: it delegates the work and relays the results.

## Roles and tools
| Role | Defined in | Tools | Responsibility |
|---|---|---|---|
| Main session | — | all | Delegates, passes the Handoff block, relays results |
| `code-reviewer` | `.claude/agents/code-reviewer.md` | Read, Grep, Glob, Bash | Read-only analysis, findings table, `## Handoff` block |
| `test-engineer` | `.claude/agents/test-engineer.md` | Read, Write, Edit, Bash, Grep, Glob | Regression tests from the Handoff block, test files only |

## Constraints given to the subagents
- `code-reviewer`: base ref `HEAD`, no file changes, no test runs.
- `test-engineer`: handle only finding R1, write the test only in
  `web/src/search.test.ts`, no application code changes, no changes to existing
  tests, no fix for the defect, no commit, no other agents. Run `npm run test:web`.
- Its config also requires that a real-defect test be marked `it.fails`, with a
  bug task file in `/tasks`.

## Isolated context
Each subagent starts with a fresh context. It knows only its config file, the
prompt from the main session and what it reads itself. The main session sees
only each subagent's final report, not its tool output.

## Reused skill
`code-reviewer` ran the `code-change-analysis` skill (from module 02) with base
`HEAD`. That skill produced the scope, affected components, risks, recommended
tests and the Handoff block.

## Handing off findings
`test-engineer` takes the `## Handoff` block verbatim, one line per risk:
`R<n> | Severity | file:line | expected behavior | AC | level`.
The main session passed only line R1, plus the evidence and `specs/search.md`.

## Controlled defect
The defect was planted on purpose as an uncommitted change in `web/src/search.ts`:
```diff
- const url = foldAscii(bookmark.url);
+ const url = foldAscii(bookmark.url.split("#")[0]);
```
`matchesSearch` stopped matching the URL fragment. That breaks D21 / AC23 (search
the full stored URL, `#` is literal) and, through D22 / AC54, the rule that keeps
the active search after creating a bookmark.

## Real findings from code-reviewer
| # | Severity | Finding |
|---|---|---|
| R1 | High | The client no longer follows the server rule or the spec; a term that matches only the fragment gives false |
| R2 | Medium | No unit test uses a URL with `#`, so the existing tests still pass |
| R3 | Low | The doc comment still says "full url" |

Recommended tests: T1 and T2 (unit), T3 (E2E), T4 (API, unverified).

## Severity normalization
The user's request called the finding "F1"; code-reviewer had numbered it R1.
F1 was mapped to R1. Its severity, `High`, already fit the `test-engineer` input
format, so it was not changed.

## Generated test (`web/src/search.test.ts`)
```ts
it.fails("R1: matches a term against the #fragment of the full stored url (AC23 / AC54, D21)", () => {
  const withFragment = bm("Docs", "https://example.com/page#Install-Guide");
  expect(matchesSearch(withFragment, "install-guide")).toBe(true);
  expect(matchesSearch(withFragment, "#install")).toBe(true);
  expect(matchesSearch(withFragment, "page#install")).toBe(true);
  expect(matchesSearch(withFragment, "nomatch")).toBe(false);
});
```
`test-engineer` also created `tasks/019-bug-web-match-search-url-fragment.md`
(Owner: frontend-dev).

## RED (real result from test-engineer)
- Without `it.fails`, the test failed at its first assertion with
  `expected false to be true`. That confirms the defect.
- Once marked `it.fails`, `npm run test:web` reported 3 files and
  178 tests passed (10.87 s). The suite was green only because the test was an
  expected failure.

## GREEN
`web/src/search.ts` was restored to `foldAscii(bookmark.url)`, and
`web/src/search.test.ts` keeps the new test.
The user reported this result: **178 passed, 0 failed, 7.10 s**.
That run was not re-run or checked in this session.
Note: in the working tree the R1 test is still marked `it.fails`. With the fix in
place, Vitest reports an `it.fails` test that passes as a failure, so per task 019
the marker should be removed.

## Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant M as Main session
  participant CR as code-reviewer
  participant TE as test-engineer
  U->>M: Review changes against HEAD
  M->>CR: Delegate (read-only, no tests)
  CR->>CR: code-change-analysis skill
  CR-->>M: Findings R1-R3 + Handoff block
  M-->>U: Findings table
  U->>M: Delegate F1 only
  M->>TE: Handoff line R1 (verbatim) + spec
  TE->>TE: Add test, run npm run test:web (RED, then it.fails)
  TE-->>M: Test file, task 019, test output
  M-->>U: Real results
  U->>U: Restore search.ts (GREEN)
```

## Limits
- Not run: `npm run test:server` and `npm run test:e2e`. `test-engineer` installed
  dependencies with `npm ci --ignore-scripts`, so the native `better-sqlite3`
  module was not built.
- The agent config files and prompts are instructions, not a security sandbox.
  An agent with Write or Bash could still touch other files. The real controls
  are the tool lists, the permission settings and human review of the diff.
