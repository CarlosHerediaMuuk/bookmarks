Bookmarks app
Stack

TypeScript everywhere. Express + SQLite in /server, React + Vite in /web.
Vitest for unit/integration, Playwright for E2E (/tests/e2e).
Layout

/specs feature specs (PM-owned)
/contracts openapi.yaml + shared types (architect-owned)
/tasks task briefs, one file per task
/server backend code /web frontend code /tests cross-cutting tests
Commands

npm run dev | npm run test:server | npm run test:web | npm test
Rules

    Run the relevant tests before saying a task is done. Paste the result.
    Never change files in /contracts unless you are the architect.
    If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
    Small commits with clear messages; never commit failing tests.
