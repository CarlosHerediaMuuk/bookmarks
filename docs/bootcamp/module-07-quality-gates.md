# Module 07 – Automated Validation & Quality Gates

## Objective
Turn the CI pipeline from Module 06 into a **quality gate**: a pull request that fails validation cannot be
merged into `main`, and the reason is visible without reading raw logs.

The module has two parts, and both are needed:

| Part | Where it lives | What it adds |
|------|----------------|--------------|
| Reporting | `.github/workflows/ci.yml` | JUnit reports, a second artifact, step identifiers, an execution summary per job |
| Enforcement | GitHub branch protection on `main` | `checks` and `e2e` become required to merge |

No application code, test or contract changes. The gate is then tested by breaking it on purpose
(see [Controlled Fault Injection](#controlled-fault-injection)).

### Which repository the evidence comes from
Two independent repositories implement this module, and **both have a PR #7 and a PR #8**. This document keeps
them apart:

| Name used here | Repository | Role |
|----------------|------------|------|
| **Reference repository** | `miguelmuuklabs/bookmarks` | Source of the execution evidence supplied for this document |
| **This repository** | `CarlosHerediaMuuk/bookmarks` | Contains this file; every workflow fragment below comes from its `ci.yml` |

The two workflows have the same jobs (`checks`, `e2e`) and the same design, but they are not the same file: step
names, artifact names and the way npm arguments are forwarded differ. Commit hashes and run IDs from one
repository do not exist in the other.

## Automated validation fundamentals
Automated validation means a machine decides whether a change meets defined criteria, the same way every time.
It has four stages:

| Stage | Question | In this project |
|-------|----------|-----------------|
| Execute | Does the change work? | `tsc`, `vite build`, Vitest, Playwright |
| Decide | Did it pass? | Exit code of each command, then the job conclusion |
| Report | What happened? | JUnit XML, Playwright HTML/JSON, execution summary, annotations |
| Enforce | What happens if it did not pass? | Branch protection blocks the merge |

Module 06 covered the first two stages and only part of the third. Without the fourth, a red pipeline is only
advice.

## Quality Gates: definition and purpose
A quality gate is a checkpoint with **objective criteria** that a change must meet before it can move on.

| Gate criterion | Verified by | Fails when |
|----------------|-------------|------------|
| Dependencies install from the lockfile | `npm ci` | `package.json` and `package-lock.json` disagree, or a package cannot be installed |
| Backend types are correct | `tsc -p server/tsconfig.json` | Any type error |
| Frontend compiles | `npm run build -w web` | Type error or Vite build error |
| Unit tests pass | Vitest in `server` and `web` | Any failed test |
| User flows work in a browser | Playwright (Chromium) | Any unexpected result, or a server that does not start |

A gate is useful when it is **automatic** (nobody has to remember it), **binary** (no "almost passed"),
**visible** (the author can see why it failed) and **enforced** (it cannot be ignored).

## Execution statuses

| Status | Meaning | Example in this pipeline |
|--------|---------|--------------------------|
| `success` | Finished without errors | All commands exited with `0` |
| `failure` | A step failed | A command exited with a non-zero code |
| `skipped` | Never ran, because a condition or dependency was not met | `e2e` when `checks` fails |
| `cancelled` | Stopped before finishing | A new commit arrives and `concurrency` cancels the older run |

`skipped` and `cancelled` say nothing about quality: the validation **did not produce a result**. They must not
be read as "passed".

## Status Checks vs Required Status Checks

| | Status check | Required status check |
|---|--------------|-----------------------|
| What it is | A result attached to a commit | A status check that a branch protection rule lists |
| Created by | GitHub Actions, one per job | A repository administrator, in the settings |
| On failure | Shows a red mark on the PR | Shows a red mark **and blocks the merge** |
| Defined in | `ci.yml` (job names) | Branch protection of `main` |

GitHub matches a required check **by name**. The jobs here have no `name:`, so their checks take the job IDs:
`checks` and `e2e`. If a job is renamed and the rule is not updated, GitHub waits for a check that never arrives,
and the PR cannot be merged.

### A skipped job is not a guarantee
GitHub reports a job skipped by a condition or by `needs` as **successful** for the purpose of required checks.
A skipped `e2e` therefore **does not block the merge by itself**, even when `e2e` is required.

| `checks` | `e2e` | Required checks | Merge |
|----------|-------|-----------------|-------|
| failure | skipped | `checks` and `e2e` | **Blocked**, because of `checks` |
| failure | skipped | only `e2e` | **Not blocked** by status checks: the skipped job counts as passed |
| success | failure | `checks` and `e2e` | **Blocked**, because of `e2e` |
| success | success | `checks` and `e2e` | Allowed |

The second row is why **both** jobs must be required. Requiring only the last job looks sufficient but leaves a
hole exactly when the first one fails.

## Branch Protection Rules
A branch protection rule sets the conditions for changing a branch. It is repository configuration, not code:
it is not in `ci.yml`, it is not versioned with the project, and cloning the repository does not copy it.

```mermaid
flowchart LR
    PR[Pull request to main] --> R1{Checks and e2e<br/>satisfied?}
    R1 -->|no| B[Merge blocked]
    R1 -->|yes| R2{Branch up to date<br/>with main?}
    R2 -->|no| B
    R2 -->|yes| M[Merge enabled]
    P[Direct push to main] --> B2[Rejected:<br/>a PR is required]
```

The exact settings are in [GitHub branch protection configuration](#github-branch-protection-configuration).

## Pipeline architecture and job dependencies

```mermaid
flowchart TD
    A[pull_request<br/>opened · synchronize · reopened] --> C[Job: checks · 15 min]
    C --> C1[Checkout · Node 20 · npm ci]
    C1 --> C2[Type-check backend<br/>id: typecheck]
    C2 --> C3[Build frontend<br/>id: build]
    C3 --> C4[Server unit tests<br/>id: test_server]
    C4 --> C5[Web unit tests<br/>id: test_web]
    C5 --> C6[Upload JUnit artifact]
    C6 --> C7[Execution summary]
    C7 --> D{checks conclusion}
    D -->|failure| X[e2e skipped]
    D -->|success| E[Job: e2e · 20 min]
    E --> E1[Checkout · Node 20 · npm ci<br/>id: e2e_install]
    E1 --> E2[Install Chromium<br/>id: browser_install]
    E2 --> E3[End-to-end tests<br/>id: e2e_tests]
    E3 --> E4[Upload Playwright artifact]
    E4 --> E5[Execution summary]
    X --> G{Branch protection<br/>on main}
    E5 --> G
    D -->|failure| G
    G -->|a required check failed| BL[Merge blocked]
    G -->|all required checks satisfied| OK[Merge enabled]
```

```yaml
  e2e:
    needs: checks
```

`needs` makes `e2e` wait for `checks` and run only if it succeeded. This saves the cost of a browser install and
three servers when a cheap check has already failed. It orders the jobs; it does not enforce anything on the PR.

Inside `checks`, every verification step has the same condition, so one failure does not hide the others:

```yaml
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
```

## Step identifiers and outcomes
An `id` lets later steps read a step's result through the `steps` context.

| Job | Step | `id` |
|-----|------|------|
| `checks` | Install dependencies | `install` |
| `checks` | Type-check backend | `typecheck` |
| `checks` | Build frontend | `build` |
| `checks` | Server unit tests | `test_server` |
| `checks` | Web unit tests | `test_web` |
| `e2e` | Install dependencies | `e2e_install` |
| `e2e` | Install Chromium with system dependencies | `browser_install` |
| `e2e` | End-to-end tests | `e2e_tests` |

Each step has two result properties:

| Property | Meaning |
|----------|---------|
| `outcome` | Result **before** `continue-on-error` is applied |
| `conclusion` | Result **after** `continue-on-error` is applied |

This workflow does not use `continue-on-error`, so both always match here. It reads `outcome` because that is
the real result of the command, and would stay correct if `continue-on-error` were added later.

## npm argument forwarding and reporters
The unit tests must print to the log **and** write a file, so Vitest needs extra flags. Getting them there is
less obvious than it looks:

```yaml
      - name: Server unit tests
        id: test_server
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: >-
          npm test -w server --
          --reporter=default
          --reporter=junit
          --outputFile.junit="$GITHUB_WORKSPACE/reports/results/junit-server.xml"
```

npm consumes one `--` and passes what follows to the script. The root script `test:server` is itself an npm
command (`npm test -w server`), so there are **two** npm processes in the chain:

| Command | What happens |
|---------|--------------|
| `npm run test:server -- --reporter=junit` | The inner `npm test` receives the flag as its own option; Vitest never sees it |
| `npm run test:server -- -- --reporter=junit` | Works: one `--` for each npm process (used by the reference repository) |
| `npm test -w server -- --reporter=junit` | Works: calls the workspace script directly, with only one npm process (**used here**) |

`npm run e2e:install -- --with-deps` needs only one `--` because that script calls `playwright` directly.

| Flag | Effect |
|------|--------|
| `--reporter=default` | Keeps the readable log; naming any reporter replaces the default one |
| `--reporter=junit` | Adds the XML report |
| `--outputFile.junit=…` | Writes only the JUnit output to a file |

The path is absolute (`$GITHUB_WORKSPACE`) because `-w server` runs Vitest inside `server/`, where a relative
path would resolve. `>-` is YAML folding: the lines are joined with spaces into one command.

## JUnit XML reporting
JUnit XML is a common format for test results that many CI tools can read. Its general shape, with placeholders
instead of real values, is:

```xml
<testsuites tests="…" failures="…" errors="…">
  <testsuite name="<test file>" tests="…" failures="…" errors="…" skipped="…">
    <testcase classname="…" name="…" time="…" />
  </testsuite>
</testsuites>
```

| Suite | File |
|-------|------|
| Backend | `reports/results/junit-server.xml` |
| Frontend | `reports/results/junit-web.xml` |

The summary step reads the totals once from the root `<testsuites>`. Vitest 2 does not write `skipped` there, so
the step adds it up from each `<testsuite>`. No test is counted twice.

GitHub does not display JUnit files natively. Here they serve as input for the summary and as a downloadable
record.

## Playwright reporting
The reporters are set in `tests/e2e/playwright.config.ts`, so CI needs no extra flags:

| Reporter / output | Location | Use |
|-------------------|----------|-----|
| `list` | Job log | Live progress |
| `html` | `playwright-report/` | Interactive report for people |
| `json` | `reports/results/playwright.json` | Input for the execution summary |
| Traces and screenshots | `test-results/` | Kept for failed tests only |

The summary uses the `stats` object of the JSON report:

| Field | Meaning |
|-------|---------|
| `expected` | Tests that ended as expected |
| `unexpected` | Tests that did not; any value above 0 fails the run |
| `flaky` | Failed first and passed on a retry; with `retries: 0` this cannot happen here |
| `skipped` | Tests that did not run |

The summary also counts **errors outside tests**, for example a server that does not start. Without it, a run
could show 0 unexpected tests and still fail with no explanation.

## Artifacts and retention policies
The runner is destroyed after each job. Artifacts are the files that survive it.

| | JUnit artifact | Playwright artifact |
|---|----------------|---------------------|
| Job | `checks` | `e2e` |
| Name | `junit-pr-<number>-attempt-<n>` | `playwright-pr-<number>-attempt-<n>` |
| Content configured | Two XML files | HTML report, JSON results, `test-results/` |
| Condition | `!cancelled()` | `!cancelled()` |
| `if-no-files-found` | `warn` | `ignore` |
| `retention-days` | 14 | 14 |

```yaml
      - name: Upload unit test reports
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: junit-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            reports/results/junit-server.xml
            reports/results/junit-web.xml
          if-no-files-found: warn
          retention-days: 14
```

- `!cancelled()` uploads the reports even after a failure, which is when they matter most.
- `warn` makes a missing JUnit file visible as a warning. It does not fail the job.
- 14 days covers the review of a PR without keeping files indefinitely. After that GitHub deletes the artifact,
  so evidence that must last has to be recorded elsewhere, as in this document.
- The number of artifacts shows how far a run got: **2** when both jobs ran, **1** when `e2e` was skipped.

## Execution Summary and `GITHUB_STEP_SUMMARY`
`GITHUB_STEP_SUMMARY` is the path of a file that GitHub provides to each step. Markdown written to it appears on
the run's summary page. Both jobs end with an `Execution summary` step that runs a short inline Node script:

```yaml
      # Reporting only: the job's result comes from the steps above, never from this one.
      - name: Execution summary
        if: ${{ !cancelled() }}
        env:
          PR_NUMBER: ${{ github.event.pull_request.number }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          MERGE_SHA: ${{ github.sha }}
          OUTCOME_TEST_SERVER: ${{ steps.test_server.outcome }}
```

(Excerpt; the full step has more variables and the script itself.)

| Section | `checks` | `e2e` |
|---------|----------|-------|
| Identification | PR, head commit, tested merge commit, run ID and attempt | Same |
| Step outcomes | Install, type-check, build, both test suites | Install, Chromium, E2E tests |
| Test counts | Tests, failures, errors, skipped, per suite and total | Expected, unexpected, flaky, skipped, errors outside tests |

- **Outcomes and counts have different sources.** Outcomes come from the `steps` context, counts from the report
  files. If they disagree, for example a failed step with no failed test, that is a useful clue.
- **Missing data is shown as missing.** If a report does not exist or cannot be parsed, the table says
  `_not available_` instead of `0`.
- **It does not hide failures.** A failed test step has already made the job fail; a readable summary does not
  change that.
- **It is still a step.** The script handles missing and malformed reports, but if it crashed for another reason,
  its non-zero exit code would fail the job.

## Exit codes and error annotations

| Mechanism | Purpose | Changes the result? |
|-----------|---------|---------------------|
| `exit 0` | Reports success | Yes: the step passes |
| `exit 1` (or any non-zero code) | Reports failure | Yes: the step fails |
| `echo "::error::message"` | Adds a visible error annotation | **No** |
| `echo "::warning::message"` | Adds a visible warning annotation | **No** |

The annotation **explains** and the exit code **decides**. A step that only prints `::error::` still passes. That
is why the injected fault uses both lines.

## GitHub branch protection configuration
Configured in **Settings → Branches → Branch protection rules**:

| Setting | Value | Reason |
|---------|-------|--------|
| Branch name pattern | `main` | The branch to protect |
| Require a pull request before merging | Enabled | Every change goes through CI |
| Require approvals | Disabled | No second reviewer is required in this exercise |
| Require status checks to pass before merging | Enabled | Turns results into a gate |
| Required checks | `checks`, `e2e` | Both, because a skipped job counts as passed |
| Require branches to be up to date before merging | Enabled | The tested merge result includes the latest `main` |
| Do not allow bypassing the above settings | Enabled | The rule also applies to administrators |
| Allow force pushes | Disabled | History of `main` cannot be rewritten |
| Allow deletions | Disabled | `main` cannot be deleted |

What was confirmed independently is listed in [Verification level](#verification-level).

## Why two Pull Requests

| | PR #7: official | PR #8: experimental |
|---|-----------------|---------------------|
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Deliver the **permanent** implementation | Demonstrate blocking and recovery |
| Contains a fault | No | Yes, later reverted |
| Final state | Open when checked | Closed without merging |

- **The rule protects `main` only.** PR #7 targets the Module 06 branch so that its diff shows only Module 07
  changes. Its checks run, but this rule does not make them required there, so PR #7 cannot demonstrate blocking.
- **The experiment needs a protected target.** PR #8 targets `main`, where a failed check does block the merge.
- **The official history stays clean.** The failure and its revert exist only on the experimental branch.

## Controlled Fault Injection
A gate that has only ever been green proves nothing about its ability to stop a bad change. Fault injection
causes a known failure and checks that the system reacts as designed.

**The fault was introduced in the workflow, not in the application or its tests.** One step was added at the end
of the `checks` job. This is the diff from commit `2df8e32` in this repository; the reference repository added
the same step in `88290eb`:

```diff
+      - name: Controlled quality gate failure
+        run: |
+          echo "::error::Intentional quality gate failure"
+          exit 1
```

This keeps the experiment isolated. Application code and tests stay correct, there is only one possible cause for
the failure, and undoing it cannot affect the product.

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant PR as PR #8 (target: main)
    participant CI as GitHub Actions
    participant BP as Branch protection
    Dev->>PR: Push the fault commit
    PR->>CI: Run the workflow
    CI-->>CI: Build and unit tests pass
    CI-->>CI: Injected step: exit 1
    CI->>BP: checks = failure, e2e = skipped
    BP->>PR: Merge blocked
    Dev->>PR: git revert and push
    PR->>CI: Run the workflow again
    CI->>BP: checks = success, e2e = success
    BP->>PR: Merge enabled
```

### Why JUnit shows passing tests in a failed run
The two results answer different questions:

| Source | Scope | Result in the fault run |
|--------|-------|-------------------------|
| JUnit XML | The tests Vitest executed | All passed |
| `checks` job | **Every** step in the job | Failed, because of the injected step |

Vitest finished and wrote its reports **before** the injected step ran, and that step is not a test. The reports
are correct: no test failed. The job is also correct: one of its steps exited with `1`.

The same applies to the execution summary. It ran before the injected step and does not list it, so it shows
only successful outcomes. **The job conclusion, not the summary or the JUnit report, is what the gate uses.**

## Recovery using `git revert`
The controlled failure was reverted in the reference repository with:

```bash
git revert --no-edit 88290eb
```

In this repository the fault commit is `2df8e32`, and its revert is `088f2e1`.

| | `git revert` | `git reset` + force push |
|---|--------------|--------------------------|
| History | Adds a new commit that undoes the change | Removes the commit |
| Audit trail | Failure and fix both stay visible | The failure disappears from the branch |
| Force push | Not needed | Needed |
| Safe on a shared branch | Yes | Risky |

`--no-edit` accepts the default message without opening an editor. Pushing the revert fires `synchronize`, which
starts a new run on the new commit. The gate reopens because the **new** commit passes; the failed run stays in
the history.

## Real execution evidence

### Reference repository (`miguelmuuklabs/bookmarks`)
Pull requests: [PR #7, official](https://github.com/miguelmuuklabs/bookmarks/pull/7) ·
[PR #8, experimental](https://github.com/miguelmuuklabs/bookmarks/pull/8)

| | Successful execution | Fault injection | Recovery |
|---|----------------------|-----------------|----------|
| Execution | [50078919767](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767) | [50081451695](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695) | [50082067689](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689) |
| PR | #7 | #8 | #8 |
| Commit | `833a53c` | `88290eb` | `9b4b83f` |
| `checks` | success (36 s) | **failure** | success |
| `e2e` | success (2 min 6 s) | **skipped** | success |
| Backend tests | 215 passed | 215 passed | Not supplied |
| Frontend tests | 178 passed | 178 passed | Not supplied |
| Playwright | 136 passed | Did not run | 136 expected, 0 unexpected, 0 flaky, 0 skipped |
| Artifacts | 2 | 1 | 2 |
| Total duration | 2 min 58 s | 27 s | 2 min 12 s |
| Merge | Not gated: target is not `main` | **Blocked** | **Enabled** |

Total for the successful execution: 215 + 178 + 136 = **529 tests passed**.

During the fault run GitHub displayed:

> Merging is blocked due to failing merge requirements.

PR #7 also has a later successful run,
[50084226293](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50084226293), on commit `18e9532`. The
figures above belong to the first one.

### This repository (`CarlosHerediaMuuk/bookmarks`)
Pull requests: [PR #7, official](https://github.com/CarlosHerediaMuuk/bookmarks/pull/7) ·
[PR #8, experimental](https://github.com/CarlosHerediaMuuk/bookmarks/pull/8)

| | Successful execution | Fault injection | Recovery |
|---|----------------------|-----------------|----------|
| Execution | [51150667276](https://github.com/CarlosHerediaMuuk/bookmarks/actions/runs/51150667276) | [51153539403](https://github.com/CarlosHerediaMuuk/bookmarks/actions/runs/51153539403) | [51154501175](https://github.com/CarlosHerediaMuuk/bookmarks/actions/runs/51154501175) |
| PR | #7 | #8 | #8 |
| Commit | `81a3a34` | `2df8e32` | `088f2e1` |
| `checks` | success (30 s) | **failure** (33 s) | success (37 s) |
| `e2e` | success (1 min 51 s) | **skipped** | success (1 min 47 s) |
| Artifacts | 2 | 1 | 2 |
| Total duration | 2 min 47 s | 39 s | 2 min 38 s |
| Test counts | Not recorded | Not recorded | Not recorded |
| Merge box | Not recorded | Not recorded | Not recorded |

In the fault run, both unit-test steps succeeded and `Controlled quality gate failure` was the only failed step.
Its annotations were:

```text
Intentional quality gate failure
Process completed with exit code 1.
```

*Not recorded* means that no evidence was available when this document was written. The figures of the reference
repository must not be copied into those cells.

### Verification level
Public GitHub API data was read on 2026-12-22, without authentication. No test was run for this document.

| Claim | Reference repository | This repository |
|-------|----------------------|-----------------|
| PR branches, run IDs, commits | Confirmed via API | Confirmed via API |
| Job conclusions, durations, artifact names and count | Confirmed via API | Confirmed via API |
| Injected step and its removal | Confirmed: workflow compared at the three commits | Confirmed in the local git history |
| `main` is protected; `checks` and `e2e` are required, for everyone | Confirmed via API | Confirmed via API |
| Remaining protection settings | Supplied by the author; not public | Not confirmed; check in Settings |
| Test counts | Supplied by the author; logs not read | Not recorded |
| "Merging is blocked…" message, merge button state | Supplied by the author; seen in the GitHub UI | Not recorded |
| Exact revert command | Supplied by the author | Revert commit confirmed; the command options are not |
| Content of the artifacts | **Not inspected** | **Not inspected** |

Artifacts are confirmed to **exist**, with their names and count. They were not downloaded or opened for this
document, so nothing is claimed about what is inside them beyond what the workflow is configured to upload.

## Node.js runtime deprecation warnings
All six runs above show this warning in each job that executed:

```text
Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24:
actions/checkout@v4, actions/setup-node@v4, actions/upload-artifact@v4.
```

It concerns the **Actions runtime**, not the project. They are two separate Node.js installations:

| | Actions runtime | Project Node.js |
|---|-----------------|-----------------|
| Runs | The internal code of `uses:` actions | `npm ci`, `tsc`, Vite, Vitest, Playwright, the summary script |
| Chosen by | The author of each action | `node-version: 20` in `setup-node` |
| Version in these runs | Forced to 24 by GitHub | 20 |
| Affected by the warning | **Yes** | **No** |
| How to resolve it | Move to action versions that target a newer runtime | Not applicable |

- Changing `node-version` would **not** remove the warning.
- The warning did not cause the fault run to fail: the successful runs show it too.
- Upgrading the project's own Node.js version is a separate decision and needs its own validation.

## Security considerations
- **Least privilege**: the workflow keeps `permissions: contents: read`. Reporting needs no write access, because
  summaries and artifacts do not use repository permissions.
- **No secrets**: none are used, so none can reach a report or a summary.
- **Safe trigger**: `pull_request`, not `pull_request_target`. Code from a fork gets no write token and no secrets.
- **No expressions inside scripts**: `${{ }}` values reach the summary script through `env:`, and the heredoc is
  quoted (`<<'NODE'`), so the shell expands nothing in it.
- **No bypass**: administrators are subject to the same rule.
- **A PR can change its own gate**: the workflow runs as defined in the PR. An author could weaken a step and keep
  the job name, and the required check would pass. With approvals disabled, no reviewer is required to notice.
  Requiring approvals and a `CODEOWNERS` entry for `.github/` would reduce this risk.
- **Readable reports**: anyone with access to the repository can read the summaries and download the artifacts,
  so tests must not print sensitive data.

## Limitations
- **Only `main` is protected.** PRs between bootcamp branches show results but are not gated by this rule.
- **The configuration is not versioned.** A change in the settings leaves no trace in git.
- **A skipped required job counts as passed.** The gate relies on `checks` also being required.
- **The injected fault was synthetic.** It proves that a failed `checks` job blocks the merge. It does not prove
  that the tests would detect a given defect, and a failing `e2e` job was not exercised.
- **`cancelled` was not exercised.** None of the documented runs ended with that status.
- **Missing reports do not fail the gate.** They produce a warning (JUnit) or nothing (Playwright) and
  `_not available_` in the summary.
- **No coverage threshold and no linter.** The gate does not measure them.
- **One environment**: Ubuntu, Node 20 and Chromium.
- **Evidence expires.** Artifacts are deleted after 14 days, and GitHub also removes old logs.

## Step-by-step reproduction guide

### 1. Generate the reports locally
Requires Node.js 20. From the repository root, in Bash (on Windows, Git Bash with Node.js on its `PATH`):

```bash
npm ci
npx --no -- tsc -p server/tsconfig.json
npm run build -w web
npm test -w server -- --reporter=default --reporter=junit --outputFile.junit="$PWD/reports/results/junit-server.xml"
npm test -w web -- --reporter=default --reporter=junit --outputFile.junit="$PWD/reports/results/junit-web.xml"
npm run e2e:install        # first time only
npm run test:e2e
```

`reports/results/`, `playwright-report/` and `test-results/` are in `.gitignore`. The execution summary only
appears on GitHub.

### 2. Open the official PR
1. Push `bootcamp/module-07-quality-gates`.
2. Open a PR against `bootcamp/module-06-github-actions`.
3. Wait for `checks` and `e2e`, then review the summary and the **Artifacts** section of the run.

### 3. Protect `main`
1. Go to **Settings → Branches** and add a rule for `main`.
2. Apply the values in [GitHub branch protection configuration](#github-branch-protection-configuration).
3. Search for `checks` and `e2e` and add both. GitHub suggests checks that have run recently, so step 2 comes
   first.

### 4. Inject the fault
```bash
git switch bootcamp/module-07-quality-gates
git switch -c bootcamp/m07-fault-injection
```

Add this step at the end of the `checks` job, after `Execution summary`:

```yaml
      - name: Controlled quality gate failure
        run: |
          echo "::error::Intentional quality gate failure"
          exit 1
```

```bash
git add .github/workflows/ci.yml
git commit -m "test: inject controlled quality gate failure"
git push -u origin bootcamp/m07-fault-injection
```

> This commit fails CI on purpose. Keep it on the experimental branch and never merge it.

Open a PR against `main` and check that `checks` fails, `e2e` is skipped, there is one artifact, and the merge is
blocked.

### 5. Recover
```bash
git log --oneline -3                  # find the hash of your fault commit
git revert --no-edit <fault-commit>
git push
```

Check that both jobs pass, there are two artifacts, and the merge button is enabled.

### 6. Close the experiment
Close the experimental PR **without merging**. Record the run IDs and results before the artifacts expire.

## Final deliverables

| Deliverable | Location | Status |
|-------------|----------|--------|
| Workflow with reporting and summaries | `.github/workflows/ci.yml` | Implemented in PR #7 |
| JUnit and Playwright artifacts | Each run's **Artifacts** section | Present in the runs; content not inspected |
| Branch protection on `main` | GitHub settings | Active, with `checks` and `e2e` required |
| Fault injection and recovery | PR #8 | Completed and closed without merging |
| Technical documentation | `docs/bootcamp/module-07-quality-gates.md` | This document |

## Conclusions
- **Reporting and enforcement are separate.** `ci.yml` produces results; branch protection gives them
  consequences. Neither is a quality gate on its own.
- **The gate was seen working in both directions.** In the reference repository, a failed `checks` blocked the
  merge, and a successful run after `git revert` enabled it. This repository reproduced the same sequence of job
  results.
- **Passing tests do not mean a passing pipeline.** The gate uses the job conclusion, which covers every step.
- **`skipped` is not `success`, although GitHub treats it that way for required checks.** Both jobs must be
  required.
- **Next improvements**: update the actions to versions with a supported runtime, require review for changes in
  `.github/`, and exercise a failure in `e2e`.
