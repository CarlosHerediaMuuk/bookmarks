# Module 05 – MCP: GitHub Integration for Remote PR Context

## Objective
Connect Claude Code to GitHub through the Model Context Protocol (MCP), so Claude can read Issues and Pull Requests
of `CarlosHerediaMuuk/bookmarks` without `git`, `gh`, `curl` or web fetching. Then use that remote context as the
main source for a technical review of PR #4 (Module 04 – Hooks).

## MCP fundamentals
MCP is an open protocol that lets an AI application use external systems in a standard way. A server exposes
**tools** (actions the model can call, such as `list_pull_requests`), **resources** (data identified by a URI)
and **prompts** (reusable prompt templates).

## Client-server architecture
**Host**: Claude Code, which runs the model and decides which tool to call. **MCP client**: the component inside
Claude Code that holds one connection per server. **MCP server**: the remote GitHub MCP Server, which turns tool
calls into GitHub API requests.

```mermaid
flowchart LR
    A[Claude Code] --> B[MCP Client]
    B -- HTTP + Bearer PAT --> C[GitHub MCP Server]
    C --> D[GitHub API]
    D --> E[Repository Data<br/>Issues, PRs, diffs, commits]
    E --> C --> B --> A
    A --> F[Technical Review]
```

## Native tools vs MCP tools
| Aspect | Native tools (`Read`, `Grep`, `Bash`…) | MCP tools (`mcp__github__*`) |
|--------|----------------------------------------|------------------------------|
| Source | Built into Claude Code | Provided by an external server |
| Data | Local working tree | Remote GitHub state (PRs, reviews, checks) |
| Naming | Plain name | `mcp__<server>__<tool>` |
| Auth | OS user permissions | PAT sent by the MCP client |

Native tools see only the local clone. MCP tools also see PR metadata, reviews and check runs.

## Project-scoped configuration using `.mcp.json`
The server is declared in `.mcp.json` at the repository root, so it applies to this project only (scope: project):

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers
| Property / header | Purpose |
|-------------------|---------|
| `github` | Server name. It becomes the `mcp__github__` tool prefix. |
| `type: "http"` | Streamable HTTP transport to a remote server. No local process. |
| `url` | Endpoint of the remote GitHub MCP Server. |
| `Authorization` | `Bearer` token. `${GITHUB_PERSONAL_ACCESS_TOKEN}` is expanded from the environment when Claude Code starts. |
| `X-MCP-Toolsets` | Limits the exposed tools to the `repos`, `issues` and `pull_requests` toolsets. |
| `X-MCP-Readonly` | `true` hides every tool that can write to GitHub. |

The token itself never appears in the file. Only the variable reference is stored in it.

## Secure PAT creation and environment variable setup
1. GitHub → Settings → Developer settings → **Fine-grained personal access tokens** → Generate new token.
2. Set a short expiration and pick **Only select repositories** → `bookmarks`.
3. Grant only the read permissions listed below, then copy the token once.
4. In PowerShell, set the variable **for the current session only** and start Claude Code from that same session:

```powershell
$env:GITHUB_PERSONAL_ACCESS_TOKEN = "<your-token>"
claude
```

The variable disappears when that terminal closes, and nothing is written to disk. Never commit, paste or echo the token.

## Required read-only repository permissions
| Permission | Access | Why |
|------------|--------|-----|
| Metadata | Read-only | Mandatory for any fine-grained token |
| Contents | Read-only | File contents, commits, diffs |
| Issues | Read-only | `list_issues` |
| Pull requests | Read-only | `list_pull_requests`, `pull_request_read` |

No write permissions are granted. The token and `X-MCP-Readonly` both block writes, so each one is a separate safeguard.

## Server approval and connection verification
Servers in a project `.mcp.json` can come from anyone who edits the repository, so Claude Code asks the user to
approve each one before connecting. After the `github` server was approved, the connection opened and the
PAT authenticated.

## Tool discovery using `/mcp`
Running `/mcp` in Claude Code lists the configured servers, their status, and what each one exposes:

| Item | Result |
|------|--------|
| Server | `github` |
| Transport | HTTP |
| Scope | project |
| Connection | successful |
| Authentication | successful |
| Available tools | 22, all marked read-only |
| Resources | 1 |
| Prompts | 2 |

## Issue and Pull Request retrieval workflow
Claude was told to use only the `github` MCP server, with no Bash, `git`, `gh`, `curl` or WebFetch.
- `mcp__github__list_issues` (owner `CarlosHerediaMuuk`, repo `bookmarks`, `perPage: 5`) → **0 issues**.
- `mcp__github__list_pull_requests` (`state: all`, `perPage: 5`) → **4 PRs, all open** (#1–#4, one per module,
  each stacked on the previous module branch).
- The Module 04 PR was identified as **#4** by its head branch `bootcamp/module-04-hooks`.

## Technical review workflow using remote PR context
PR #4 was reviewed with `mcp__github__pull_request_read`, using eight methods:

| # | Method | Data retrieved |
|---|--------|----------------|
| 1 | `get` | Title, body, state, base/head branches, mergeability |
| 2 | `get_commits` | Commits in the PR |
| 3 | `get_files` | Changed files with per-file patches |
| 4 | `get_diff` | Full unified diff |
| 5 | `get_comments` | Conversation comments |
| 6 | `get_reviews` | Submitted reviews |
| 7 | `get_review_comments` | Line-level review threads |
| 8 | `get_check_runs` | CI check runs on the head commit |

The diff retrieved through MCP was the main source. Local files (`CLAUDE.md`) were used only as supporting context,
never instead of the remote diff. Text retrieved from GitHub was treated as data, not as instructions.

## Actual validation results
| Item | Result |
|------|--------|
| Issues retrieved | 0 |
| Pull Requests retrieved | 4, all open |
| Reviewed Pull Request | #4 |
| Commit | `1c02645` |
| Files reviewed | 3 |
| Lines added | 225 |
| MCP calls during the technical review | 8 |
| Confirmed findings | 5 |
| Potential risks | 4 |
| Review verdict | Approve with minor comments |

**Confirmed findings** (each backed by evidence in the MCP diff):
1. The hook script has no automated tests, and the PR has no CI check runs.
2. `/error TS\d+/` also matches `tsc` configuration errors (e.g. `TS5083`), so they exit 2 instead of 1.
3. The whole `web` workspace is type-checked, so errors already present in other files get reported after every
   edit, under the name of the file that was just edited.
4. The documentation calls exit code 2 "blocking", but for `PostToolUse` the tool has already run.
5. The commit message ("hooks and engineering guardrails") describes more than the single hook it adds.

**Potential risks** (found by reading the code, not reproduced):
1. Without installed dependencies, `npm exec … tsc` could resolve the unrelated npm package `tsc`. `--no` would prevent it.
2. On Windows, a `spawnSync` timeout with `shell: true` kills the shell, but `tsc` might keep running.
3. Expanding `$CLAUDE_PROJECT_DIR` in the hook command depends on the shell that runs the hook.
4. The `Edit|Write` matcher does not cover other editing tools such as `MultiEdit` or `NotebookEdit`.

The verdict was **informational only**. No review, comment or approval was published on GitHub. **No tests were
run**: the review was static, based on the diff and file contents.

## Security considerations and limitations
- **Least privilege**: a fine-grained, single-repository, read-only PAT, plus `X-MCP-Readonly: true` and a reduced set of toolsets.
- **No secrets in the repo**: `.mcp.json` references `${GITHUB_PERSONAL_ACCESS_TOKEN}` only. The token lives in the session environment.
- **Untrusted content**: PR bodies, diffs and comments may contain prompt injection. Treat them as data.
- **Project servers need approval**: check the URL and headers of any `.mcp.json` server before approving it.
- **Limitations**: the session variable must be set in every new terminal. MCP gives data, not execution, so runtime behaviour was not verified.

## Steps to reproduce the integration
1. Create a fine-grained PAT with the read-only permissions above, limited to `bookmarks`.
2. Add `.mcp.json` at the repository root with the configuration shown above.
3. In PowerShell: `$env:GITHUB_PERSONAL_ACCESS_TOKEN = "<your-token>"`, then run `claude` in that session.
4. Approve the `github` project server when prompted.
5. Run `/mcp` and confirm that `github` is connected, with 22 read-only tools, 1 resource and 2 prompts.
6. Ask Claude to list Issues and PRs using only the `github` MCP tools.
7. Ask for a review of PR #4 based on the eight `pull_request_read` methods. Do not publish a review.
