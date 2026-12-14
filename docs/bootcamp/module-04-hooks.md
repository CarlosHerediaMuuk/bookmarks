# Module 04 – Hooks: Automatic TypeScript Validation with PostToolUse

## Objective
Show that a Claude Code hook can type-check code automatically after Claude edits it. To do that, we added a
controlled TypeScript error, watched the hook detect and report it, then restored the original code.

## Claude Code execution lifecycle
Claude decides to call a tool, such as `Edit`. The tool runs and changes the file. Claude Code then fires the
`PostToolUse` event and runs every hook whose matcher fits the tool name. The hook's result goes back to Claude
before Claude's next step.

## PostToolUse event and Edit/Write matcher
`PostToolUse` runs **after** a tool has finished successfully. The matcher `Edit|Write` is a regular expression,
so the hook runs only when Claude uses `Edit` or `Write`. Calls to `Read`, `Bash` and other tools do not start it.

## Hooks configuration in settings.json
`.claude/settings.json` configures the hook:

```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write", "hooks": [ {
  "type": "command",
  "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"",
  "timeout": 120 } ] } ] } }
```

`$CLAUDE_PROJECT_DIR` makes the path independent of the current directory. `timeout` is in seconds.

## Validation script responsibilities
`.claude/hooks/validate-code.mjs` does the following:
- Reads the event, decides whether the edited file is in scope, and runs `npm exec -w web -- tsc --noEmit`.
- Reports the result through its exit code, and through stderr when the check fails.
- **Never fixes code.** It only detects and reports problems.

## JSON input through stdin
Claude Code passes the event as JSON on stdin. The script reads all of stdin, parses it, and takes
`tool_input.file_path`. If the JSON cannot be parsed, the script exits with code 1. If there is no `file_path`,
it exits with code 0.

## File scope and execution constraints
- Only `.ts`/`.tsx` files under `web/src/` are checked. Every other path exits 0 straight away.
- The script uses the project root from `CLAUDE_PROJECT_DIR`. If that is not set, it falls back to the event's
  `cwd`, then to `process.cwd()`.
- `tsc` gets an internal timeout of 100 s, so it stops before the 120 s limit of the hook itself.
- The script type-checks the whole `web` workspace, not just the edited file. It runs no unit, integration or E2E tests.

## Exit codes 0, 1 and 2
| Code | Meaning | Effect in Claude Code |
|------|---------|-----------------------|
| 0 | Check passed, or the file is out of scope | Claude does not see stdout (it appears only in the transcript view) |
| 1 | Infrastructure error (bad input, npm/tsc failure, timeout, signal) | Non-blocking: the error is shown to the user, not fed back to Claude |
| 2 | TypeScript errors (`error TS\d+` in the output) | Blocking: stderr is sent back to Claude as feedback |

## Windows and macOS compatibility design
- On Windows `npm` is `npm.cmd`, which needs a shell. The script passes one command string with `shell: true`.
  On macOS and Linux it calls `spawnSync('npm', args)` without a shell.
- Paths go through `path.relative`/`path.resolve` and are converted to `/` separators, so the `web/src/` scope
  check works the same on every OS.
- `windowsHide: true` stops a console window from opening on Windows.

## Execution flow

```mermaid
flowchart TD
    A[Claude calls Edit or Write] --> B[Tool modifies the file]
    B --> C{PostToolUse matcher<br/>Edit or Write?}
    C -- no --> Z[No hook runs]
    C -- yes --> D[validate-code.mjs reads JSON from stdin]
    D --> E{.ts or .tsx file<br/>under web/src/?}
    E -- no --> F[exit 0, nothing reported]
    E -- yes --> G[npm exec -w web -- tsc --noEmit]
    G --> H{Result}
    H -- tsc OK --> I[exit 0: no message shown to Claude]
    H -- error TS found --> J[exit 2: stderr sent to Claude as blocking feedback]
    H -- infra failure --> K[exit 1: non-blocking error shown to user]
    J --> L[Claude reports the errors; the edit stays in the file]
```

## Controlled TypeScript error introduced
Before the exercise, a separate TypeScript check of the starting code exited with code 0. Then we used `Edit` to
change line 20 of `web/src/search.ts`:

```ts
const url = foldAscii(bookmark.url);          // original
const url: number = foldAscii(bookmark.url);  // controlled error
```

## Actual automatic Hook execution
We did not run anything by hand. The hook ran automatically right after `Edit` and returned this blocking error:

```
[validate-code] FAILED: TypeScript errors in web after editing web/src/search.ts
src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
```

## Detected errors TS2322 and TS2339
- **TS2322** (line 20): `foldAscii` returns a `string`, which cannot be assigned to a variable declared as `number`.
- **TS2339** (line 25): because `url` is now typed as `number`, `url.includes(folded)` is invalid. This follows from
  the first error.

As the exercise required, Claude did not fix either error at that point.

## Application code restoration
We used `Edit` again to put back `const url = foldAscii(bookmark.url);`. The hook ran again and **reported no
error**. On success the script writes `PASSED` to stdout and exits 0, but Claude Code does not show stdout from a
successful `PostToolUse` hook to Claude. So **no explicit success message appeared**. A separate TypeScript check
run afterwards confirmed the result, with exit code 0. No changes to application code remain.

## Results summary
| Step | Result |
|------|--------|
| Initial TypeScript validation (independent run) | exit code 0 |
| Automatic hook run after the controlled error | TS2322 and TS2339 detected (exit 2) |
| Restoration with `Edit` | original line restored |
| Automatic hook run after restoration | no hook error reported |
| Final TypeScript validation (independent run) | exit code 0 |
| Remaining application code changes | none |

## Lessons learned and limitations
- **PostToolUse detects and reports problems. It does not prevent or undo an edit.** The faulty line was already
  written to disk when the hook ran. A `PreToolUse` hook would be needed to block a change before it is written.
- A pass is silent to Claude. The absence of an error is not explicit proof of success, so an independent check
  was used to confirm the final state.
- The hook only type-checks the `web` workspace. It does not run unit, integration or E2E tests, and none were
  run in this exercise.
- Type-checking the whole workspace after every in-scope edit adds latency. Large projects may need incremental
  checks.
- Exit code 2 is the only code whose message reaches Claude. Infrastructure failures (exit 1) do not block and are
  easy to miss.
