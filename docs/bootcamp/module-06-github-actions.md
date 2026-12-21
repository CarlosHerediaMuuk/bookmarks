# Module 06 – GitHub Actions: Continuous Integration

## Objective
Add a Continuous Integration (CI) pipeline with GitHub Actions. On every pull request it type-checks the
backend, builds the frontend, and runs the unit and end-to-end (E2E) tests of the `bookmarks` app. A pull
request can then be judged on the results GitHub reports, not on what someone says they ran on their machine.

The whole pipeline is one file: `.github/workflows/ci.yml`. It changes no application code and uses no
secrets.

## Continuous Integration fundamentals
CI means each proposed change is built and tested automatically, in a clean environment, before it is merged.
In this project that clean environment matters for three reasons:

- **Reproducibility**: `npm ci` installs exactly what `package-lock.json` says, on a fresh Ubuntu VM.
- **Same commands as local**: CI calls the npm scripts from `CLAUDE.md` (`npm run test:server`,
  `npm run test:web`, `npm run build -w web`, `npm run test:e2e`). It does not keep its own copies of them.
- **Visible evidence**: each step shows pass or fail on the PR, and the Playwright reports are kept as a
  downloadable artifact.

## Pipeline architecture

```mermaid
flowchart TD
    A[pull_request<br/>opened · synchronize · reopened] --> B{concurrency<br/>ci-pr-&lt;number&gt;}
    B -->|cancels older run of same PR| C[Job: checks<br/>ubuntu-latest · 15 min]
    C --> C1[Checkout] --> C2[Setup Node 20 + npm cache] --> C3[npm ci]
    C3 --> C4[Type-check backend]
    C3 --> C5[Build frontend]
    C3 --> C6[Server unit tests]
    C3 --> C7[Web unit tests]
    C4 & C5 & C6 & C7 --> D{all checks steps<br/>succeeded?}
    D -->|no| X[e2e skipped<br/>run fails]
    D -->|yes| E[Job: e2e<br/>needs: checks · 20 min]
    E --> E1[Checkout] --> E2[Setup Node 20 + npm cache] --> E3[npm ci]
    E3 --> E4[Install Chromium --with-deps] --> E5[npm run test:e2e]
    E5 --> E6[Upload Playwright artifacts<br/>if: !cancelled]
```

In the `checks` job the four verification steps run **in order**, one after another. The diagram draws them
side by side because none of them depends on another's result: each one runs as long as `npm ci` succeeded
(see [Exit codes and step conditions](#exit-codes-and-step-conditions)).

## YAML workflow structure
A workflow is a YAML file in `.github/workflows/`. Its top-level keys are:

| Key | Value in `ci.yml` | Purpose |
|-----|-------------------|---------|
| `name` | `Continuous Integration` | Name shown in the Actions tab and in PR checks |
| `on` | `pull_request` | Events that start the workflow |
| `permissions` | `contents: read` | Scope of the automatic `GITHUB_TOKEN` |
| `concurrency` | `ci-pr-<number>` | Which runs cancel each other |
| `jobs` | `checks`, `e2e` | The work to do |

## Triggers

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```

| Activity type | When it fires |
|---------------|---------------|
| `opened` | A PR is created |
| `synchronize` | New commits are pushed to the PR's head branch |
| `reopened` | A closed PR is reopened |

These three are also GitHub's default types for `pull_request`. Listing them makes the intent explicit. For
`pull_request`, GitHub checks out the **merge commit** of the PR into its base branch, so CI tests the result of
merging, not the branch alone.

There is no `push` trigger. Commits pushed straight to `main`, or to a branch with no open PR, are not checked
(see [Limitations](#limitations)).

## Jobs
A job is a set of steps that runs on one runner. Jobs run in parallel unless `needs` orders them.

| Job | Runner | Timeout | Depends on | Purpose |
|-----|--------|---------|------------|---------|
| `checks` | `ubuntu-latest` | 15 min | – | Fast checks: types, build, unit tests |
| `e2e` | `ubuntu-latest` | 20 min | `checks` | Slow checks: real browser against real servers |

`timeout-minutes` stops a job that hangs (for example a Playwright `webServer` that never becomes ready).
Without it, GitHub's default limit is 6 hours.

## Steps
A step is one command (`run`) or one reusable action (`uses`). Steps in a job share the same filesystem and run
in order.

**`checks`**

| # | Step | Kind | Command / action |
|---|------|------|------------------|
| 1 | Checkout | `uses` | `actions/checkout@v4` |
| 2 | Set up Node.js | `uses` | `actions/setup-node@v4` (Node 20, npm cache) |
| 3 | Install dependencies | `run` | `npm ci` (has `id: install`) |
| 4 | Type-check backend | `run` | `npx --no -- tsc -p server/tsconfig.json` |
| 5 | Build frontend | `run` | `npm run build -w web` |
| 6 | Server unit tests | `run` | `npm run test:server` |
| 7 | Web unit tests | `run` | `npm run test:web` |

**`e2e`**

| # | Step | Kind | Command / action |
|---|------|------|------------------|
| 1 | Checkout | `uses` | `actions/checkout@v4` |
| 2 | Set up Node.js | `uses` | `actions/setup-node@v4` (Node 20, npm cache) |
| 3 | Install dependencies | `run` | `npm ci` |
| 4 | Install Chromium with system dependencies | `run` | `npm run e2e:install -- --with-deps` |
| 5 | End-to-end tests | `run` | `npm run test:e2e` |
| 6 | Upload Playwright artifacts | `uses` | `actions/upload-artifact@v4` |

Jobs do not share a filesystem, so `e2e` checks out the code and installs dependencies again.

## Runners
A runner is the machine that runs a job. Both jobs use `ubuntu-latest`, a GitHub-hosted Linux VM that is
created for the job and thrown away afterwards. Nothing (files, databases, browsers) carries over between jobs
or runs, except what the cache or an artifact stores on purpose.

This matches the E2E design in `tests/e2e/playwright.config.ts`. Every run creates its own temporary database
directory with `mkdtempSync`, and starts its own servers on ports 3001, 3002 and 5173 with
`reuseExistingServer: false`. A fresh VM never has anything already listening on those ports.

## `uses`, `with` and `run`

| Keyword | Meaning | Example from `ci.yml` |
|---------|---------|-----------------------|
| `uses` | Run a published action, pinned to a version (`owner/repo@ref`) | `uses: actions/checkout@v4` |
| `with` | Inputs for that action | `node-version: 20`, `cache: npm` |
| `run` | A shell command (bash on Ubuntu) | `run: npm ci` |

```yaml
      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm

      - name: Install dependencies
        id: install
        run: npm ci
```

`id` gives a step a name that later expressions can use, here `steps.install.outcome`.

Actions are pinned to a **major version tag** (`@v4`). That picks up compatible fixes automatically, but the tag
can move. Pinning to a full commit SHA is stricter (see [Security considerations](#security-considerations)).

## Variables and contexts
`ci.yml` has no `env:` block and defines no repository variables. It only reads values that GitHub provides,
through `${{ }}` expressions:

| Expression | Where | Value |
|------------|-------|-------|
| `github.event.pull_request.number` | `concurrency.group`, artifact name | Number of the PR |
| `github.run_attempt` | artifact name | 1 for the first run, +1 on each re-run |
| `steps.install.outcome` | `if:` of the `checks` steps | `success`, `failure`, `cancelled` or `skipped` |
| `cancelled()` | `if:` conditions | `true` when the run was cancelled |

GitHub also sets `CI=true` on every runner. The Playwright config reads it:

```ts
forbidOnly: !!process.env.CI,
```

So a test left as `test.only` makes the E2E job fail in CI instead of silently skipping every other test.

## Secrets
The workflow uses **no secrets**. It needs no tokens, keys or passwords: it installs public npm packages, runs
the app on `localhost`, and uploads artifacts with the token GitHub provides.

This is on purpose. The PAT from Module 05 (`GITHUB_PERSONAL_ACCESS_TOKEN`) is used only by Claude Code's MCP
client on the developer's machine. It is not stored as a repository secret and CI never sees it.

## `GITHUB_TOKEN` and permissions
For every job GitHub creates a short-lived `GITHUB_TOKEN`. It expires when the job ends. `actions/checkout` uses
it by default to clone the repository. The `permissions` key limits what this token can do:

```yaml
permissions:
  contents: read
```

| Need | Covered by |
|------|------------|
| Clone the repository | `contents: read` |
| Upload artifacts | Not governed by `permissions`; the artifact service uses its own runtime token |
| Write to the repository, PRs, issues, releases | Not granted, so any attempt fails |

Once a workflow sets `permissions`, every scope it does not list is `none`. A compromised dependency or action
running in this job cannot push code, comment on PRs or change labels.

For PRs from **forks**, GitHub already gives `pull_request` workflows a read-only token and does not pass
secrets. The explicit `contents: read` makes same-repository PRs just as restricted.

## Dependency installation with `npm ci`
`npm ci` is the install command meant for CI:

| `npm ci` | `npm install` |
|----------|---------------|
| Installs exactly the versions in `package-lock.json` | May resolve newer versions and update the lockfile |
| Fails if `package.json` and the lockfile disagree | Silently brings them back in line |
| Deletes any existing `node_modules` first | Reuses what is there |
| Never writes `package.json` or the lockfile | May write both |

The repository uses npm workspaces (`server`, `web`). One `npm ci` at the root installs both workspaces and the
root dev dependencies (`@playwright/test`, `concurrently`). This includes `better-sqlite3`, a native module.
`npm ci` installs a prebuilt binary for it, or compiles it on the runner if none matches.

## Caching
```yaml
        with:
          node-version: 20
          cache: npm
```

`cache: npm` makes `setup-node` cache npm's download cache (`~/.npm`), keyed by a hash of `package-lock.json`.

- **What it speeds up**: downloading packages. When the lockfile is unchanged, `npm ci` reads them from the
  restored cache instead of the npm registry.
- **What it does not cache**: `node_modules` (`npm ci` deletes and rebuilds it every time) or the Playwright
  Chromium browser, which `npm run e2e:install` downloads again in every `e2e` run.
- **Invalidation**: any change to `package-lock.json` produces a new key, so a stale cache cannot be used with a
  different dependency tree.

## Concurrency
```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

All runs for the same PR share one group (`ci-pr-12`, for example). When a new commit is pushed while an
earlier run is still going, GitHub cancels the earlier run and keeps only the newest. A run that is no longer
the PR's current state wastes runner minutes and cannot change the outcome.

Different PRs have different groups, so they never cancel each other.

## Job dependencies with `needs`
```yaml
  e2e:
    needs: checks
```

`e2e` starts only after `checks` has finished **successfully**. If any `checks` step fails, `e2e` is
**skipped**. Type errors, a broken build or failing unit tests are cheap to find. The E2E job costs more: it
installs a browser and its system packages and starts three servers. There is no point paying for it when a
fast check has already failed.

## Static analysis
The only static analysis in this pipeline is the TypeScript compiler. There is no linter (such as ESLint) in the
repository, so CI runs none.

| Workspace | Step | How |
|-----------|------|-----|
| `server` | Type-check backend | `npx --no -- tsc -p server/tsconfig.json`; that config has `strict: true` and `noEmit: true`, so it only checks |
| `web` | Build frontend | `npm run build -w web`, which runs `tsc && vite build`; a type error stops the build before Vite runs |

`npx --no` forbids `npx` from downloading a package. If `typescript` were missing from the installed
dependencies, the step fails instead of quietly fetching whatever `tsc` version the registry offers.

Locally, the Module 04 PostToolUse hook (`.claude/hooks/validate-code.mjs`) does a similar type check of `web`
while Claude edits. CI repeats it for every change, whoever wrote it, and also checks `server`.

## Automated tests

| Layer | Step | Tool | Environment |
|-------|------|------|-------------|
| Server unit | `npm run test:server` | Vitest | Node |
| Web unit | `npm run test:web` | Vitest | jsdom |
| End-to-end | `npm run test:e2e` | Playwright (Chromium) | Real API on :3001, legacy-DB API on :3002, Vite on :5173 |

Playwright starts all three servers through its `webServer` config. The workflow does not have to start them,
and runs E2E with one worker and `retries: 0`, the same as locally.

**Known expected failure.** `web/src/search.test.ts` has a regression test, R1, written as `it.fails`. It records
a real defect: the client's `matchesSearch` ignores the URL `#fragment`, while the server does not. The fix is
tracked in `tasks/019-bug-web-match-search-url-fragment.md`. Vitest reports `it.fails` as **passed** while the
assertion keeps failing, so it does not block CI. Once the bug is fixed, Vitest reports the test as failed until
it is changed to a plain `it`, as task 019 says.

## Artifacts
```yaml
      - name: Upload Playwright artifacts
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            playwright-report/
            reports/results/playwright.json
            test-results/
          if-no-files-found: ignore
          retention-days: 14
```

| Setting | Effect |
|---------|--------|
| `if: ${{ !cancelled() }}` | Upload even when the E2E step failed; that is when the report is most useful |
| `name` | Includes the PR number and the attempt, so a re-run does not clash with the earlier upload |
| `path` | The three outputs from `playwright.config.ts`: HTML report, JSON results, traces/screenshots of failed tests |
| `if-no-files-found: ignore` | Do not fail the job when a folder is missing (e.g. `test-results/` after an all-green run) |
| `retention-days: 14` | GitHub deletes the artifact after 14 days |

These paths are in `.gitignore`, so they never reach the repository. The artifact is the only place they are
kept after the runner is thrown away.

Because of `if-no-files-found: ignore`, a green upload step does not prove that an artifact exists. Only the
**Artifacts** section of the run summary page shows whether one was created and what it contains.

## Exit codes and step conditions
Every `run` step passes or fails on the **exit code** of its command: `0` means success, anything else means
failure. `tsc`, `vite build`, Vitest and Playwright all exit non-zero when there are errors or failed tests.

By default, once a step fails, the following steps in that job are skipped. The `checks` job changes that:

```yaml
      - name: Type-check backend
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json
```

| Situation | Effect |
|-----------|--------|
| `npm ci` fails | Steps 4–7 are skipped; without dependencies their results would be meaningless |
| Type-check fails | Build and both unit-test steps **still run** |
| Any step fails | The job still ends as **failed** and `e2e` is skipped |
| Run cancelled (new commit, concurrency) | `!cancelled()` is false, so the remaining steps are skipped |

One push therefore reports **every** failing check at once, not only the first. Writing an `if:` with a status
function such as `cancelled()` replaces GitHub's implicit `success()`, so the step runs after earlier failures.

The `e2e` job has no such conditions. If its `npm ci` or browser install fails, the test step cannot run, so
stopping is correct. Only the artifact upload uses `!cancelled()`.

## Results

> The values below must come from real runs. Leave a field as *pending* until there is evidence for it. Do not
> estimate durations or test counts.

### Local verification
Commands run from the repository root (see [Steps to reproduce](#steps-to-reproduce-the-pipeline)):

| Command | Result | Observed output |
|---------|--------|-----------------|
| `npx --no -- tsc -p server/tsconfig.json` | *pending* | *pending* |
| `npm run build -w web` | *pending* | *pending* |
| `npm run test:server` | *pending* | *pending* |
| `npm run test:web` | *pending* | *pending* |
| `npm run test:e2e` | *pending* | *pending* |

```text
<paste the observed local output here>
```

### GitHub Actions run
| Item | Observed |
|------|----------|
| Pull request | *pending* |
| Run URL | *pending* |
| Trigger event / activity type | *pending* |
| `checks` job conclusion | *pending* |
| `e2e` job conclusion | *pending* |
| Artifact listed in the run summary | *pending* (do not mark as present without seeing it in the run's Artifacts section) |

```text
<paste the relevant job log lines here>
```

### Node.js runtime warning for Actions v4
*Pending.* Record this only if a run's annotations or logs show a warning about the Node.js runtime used by
`actions/checkout@v4`, `actions/setup-node@v4` or `actions/upload-artifact@v4`. Paste the exact text, and the run
it came from, here. If no run shows the warning, delete this subsection.

## Security considerations
- **Least privilege**: `permissions: contents: read` for the whole workflow; no job asks for more.
- **No secrets**: nothing in the workflow can leak a credential, because it has none.
- **Safe trigger**: `pull_request`, not `pull_request_target`. Code from a fork runs with a read-only token and
  without the repository's secrets.
- **No untrusted input in shell commands**: the only `${{ }}` values are the PR number and the run attempt (both
  integers), and they appear in `concurrency` and an artifact name, never inside a `run:` script. PR titles,
  branch names and bodies, which an attacker controls, are never put into a shell command.
- **Locked dependencies**: `npm ci` installs only what `package-lock.json` lists, with its integrity hashes.
- **`npx --no`**: the type check cannot download a different package if `typescript` is missing.
- **Action pinning**: first-party `actions/*` are pinned to `@v4` tags. Pinning to full commit SHAs would protect
  against a moved tag, at the cost of updating them by hand.
- **Artifacts are readable**: anyone who can read the repository can download Playwright traces and screenshots
  for 14 days. The E2E data is synthetic and the databases are temporary, but nothing sensitive should be
  written to test output.

## Limitations
- **PRs only**: no `push` trigger, so direct pushes to `main` and branches with no PR are not checked.
- **One environment**: Ubuntu, Node 20 and Chromium only. Windows (the local development OS), other Node
  versions, Firefox and WebKit are not tested.
- **No linter or format check**: static analysis is limited to `tsc`.
- **No coverage report or threshold.**
- **Duplicated setup**: `e2e` repeats checkout, Node setup and `npm ci`, and downloads Chromium on every run;
  only the npm download cache is shared.
- **Fixed ports**: E2E needs 3001, 3002 and 5173 free. A fresh runner always has them free, but this would
  matter on a self-hosted runner.
- **CI does not enforce merging**: a failed run marks the PR, but blocking the merge requires a branch protection
  rule (or ruleset) on `main` that requires the `checks` and `e2e` jobs. That is repository configuration, not
  part of `ci.yml`.
- **Expected failures stay green**: `it.fails` tests (R1) pass, so a known defect does not show up as a red check.

## Steps to reproduce the pipeline

### Locally (same commands as CI)
Requires Node.js 20 and a clean working tree. From the repository root:

```bash
npm ci
npx --no -- tsc -p server/tsconfig.json
npm run build -w web
npm run test:server
npm run test:web
npm run e2e:install        # first time only; CI adds --with-deps for Linux system packages
npm run test:e2e
```

To mimic CI more closely, set `CI=true` before `npm run test:e2e` so `forbidOnly` applies. Ports 3001, 3002 and
5173 must be free, because the E2E config does not reuse running servers. After a run, the reports are in
`playwright-report/`, `reports/results/playwright.json` and `test-results/`.

### On GitHub
1. Push a branch that contains `.github/workflows/ci.yml`.
2. Open a pull request against `main`. The `opened` event starts the workflow.
3. Open the PR's **Checks** tab, or **Actions → Continuous Integration**, and follow the `checks` and `e2e` jobs.
4. Push another commit to the same branch. `synchronize` starts a new run, and `concurrency` cancels the old one
   if it is still running.
5. When `e2e` has finished, open the run summary and check the **Artifacts** section for
   `playwright-pr-<number>-attempt-<n>`.
6. Optional: use **Re-run jobs** to see `github.run_attempt` go up in the artifact name.
7. Record what you observed in [Results](#results).
