# Bookmarks

TypeScript monorepo (npm workspaces):

- `server/` — Express API backed by SQLite (`better-sqlite3`), exposes `GET /health`
- `web/` — React + Vite app that calls `/health` and displays the result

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
- Web: http://localhost:5173 (Vite proxies `/health` to the API)

Environment variables for the server: `PORT` (default `3001`), `DB_PATH` (default `data.db`).

## Test

```sh
npm test            # both workspaces
npm run test:server # server only
npm run test:web    # web only
```
