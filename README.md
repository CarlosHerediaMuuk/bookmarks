# Bookmarks

TypeScript monorepo (npm workspaces):

- `server/` — Express API backed by SQLite (`better-sqlite3`):
  - `GET /health`
  - `GET /bookmarks`, optionally filtered with `?tag=<tag>`, `?favorite=true` and/or `?search=<words>` (trimmed, up to 200 characters; every word must match the title, URL or a tag; combines with `tag` and `favorite`)
  - `POST /bookmarks` (url, title, optional tags)
  - `PATCH /bookmarks/{id}` (mark or unmark a favorite)
  - `DELETE /bookmarks/{id}`
- `web/` — React + Vite app: server health, a form to save bookmarks with tags, and the saved list with a search box, tag filters, favorite stars and a "Favorites only" view
- `contracts/` — `openapi.yaml` (v0.5.0) and the shared TypeScript types
- `specs/`, `tasks/` — feature specs and task briefs (see `CLAUDE.md`)
- `tests/e2e/` — Playwright end-to-end tests

## Requirements

- Node.js 20+
- npm 10+

## Setup

```sh
npm install
```

## Run

```sh
npm run dev
```

- API: http://localhost:3001/health
- Web: http://localhost:5173 (Vite proxies `/health` and `/bookmarks` to the API)

Environment variables for the server: `PORT` (default `3001`), `DB_PATH` (default `data.db`). Existing database files are upgraded in place when the server starts.

## Test

```sh
npm test            # both workspaces
npm run test:server # server only
npm run test:web    # web only
```

End-to-end tests (Playwright, against the real server and a fresh temporary database):

```sh
npm run e2e:install # once: installs the Chromium browser
npm run test:e2e
```

`test:e2e` starts its own servers on ports 3001, 3002 and 5173, so stop `npm run dev` first. It runs only on macOS and Linux.
