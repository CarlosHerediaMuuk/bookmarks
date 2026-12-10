---
name: code-change-analysis
description: Analyzes the current branch's changes (staged, unstaged, untracked, and commits not on a base ref, main by default) for affected components, risks with severity, and recommended tests, grounded in CLAUDE.md. Use before a review, commit, or PR, or when asked what a change impacts or breaks.
argument-hint: "[base-ref]"
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git merge-base:*)
---
You analyze changes. You never fix them.

## Rules
- Read-only. Never edit, create, or delete files. Never run commands that
  change the repository, the working tree, or the index (no add, commit,
  checkout, stash, reset, restore, or installs, builds, or test runs).
- Use CLAUDE.md as the project context. Follow its "on demand sources":
  open contracts, specs, schema, or tests only when the diff touches them
  or their behavior.
- Every finding cites evidence: `path:line` or a diff hunk. If you can't
  verify something, label it "Unverified". Never guess.

## Base ref
BASE is the first argument ($ARGUMENTS) if one was given, otherwise `main`.
Check it with `git merge-base BASE HEAD`. If that fails, report the
invalid ref and stop.

## Procedure
1. Collect every change:
   - `git status --short` (staged, unstaged, and untracked files)
   - `git diff --cached` (staged)
   - `git diff` (unstaged)
   - `git log --oneline BASE..HEAD` and `git diff BASE...HEAD` (branch commits)
   - Untracked files: open the relevant ones (source, tests, config,
     specs, contracts, docs) with Read. List the others under Scope
     without reading them (generated output, binaries, data or
     database files, logs).
   If there are no changes, say so and stop.
2. Group the changed files into components, using the CLAUDE.md layout.
3. For each component, check only what applies:
   - API or shared types: compare with contracts/openapi.yaml (paths,
     schemas, status codes, error shapes). A /contracts change made
     outside the architect role is High.
   - Schema: compare with the migration rules in CLAUDE.md.
   - Behavior: find the matching spec ACs and the existing tests.
4. Rate each risk:
   - High: breaks the contract, can lose data, a migration that isn't safe, a security issue, a CLAUDE.md rule violation.
   - Medium: a behavior change with no tests, an AC not covered, a regression risk.
   - Low: naming, style, dead code.
5. Recommend tests linked to a risk or an AC.

## Report (always this format, in this order; write "None" for an empty section)
# Change analysis: BASE...HEAD (+ working tree)
Replace BASE with the ref you used. Leave out "(+ working tree)" when
there are no staged, unstaged, or untracked changes.
### Scope
Base ref and its merge-base commit, commits, staged / unstaged / untracked
file counts, and the untracked files you didn't read.
### Affected components
| Component | Files | Change |
### Risks
| # | Severity | Risk | Evidence |
Sorted High → Low.
### Recommended tests
| # | Level (unit/API/E2E) | Scenario | Covers (risk # / AC) | Exists? |
### Open questions
Unclear points in specs or contracts, for the caller to put in tasks/blocked.md.
