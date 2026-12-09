# Bookmarks app

## Stack
TypeScript, ESM. Express 4 + better-sqlite3 + zod en /server; React 18 + Vite 5 en /web.
npm workspaces (server, web). Vitest (jsdom en web), Playwright en /tests/e2e.

## Layout
/specs specs con ACs (PM) · /contracts openapi.yaml + types.ts (architect)
/tasks una tarea por archivo (formato: tasks/TEMPLATE.md) · /server · /web · /tests/e2e
Roles de agentes: .claude/agents/

## Comandos
npm run dev | npm test | npm run test:server | npm run test:web
npm run test:e2e (primera vez: npm run e2e:install) | npm run build -w web

## Hechos clave
- Puertos: API 3001 (PORT), Vite 5173 con proxy a 3001, servidor E2E con BD antigua en 3002.
- BD: DB_PATH (por defecto data.db). Las migraciones son idempotentes dentro de server/src/db.ts; no hay herramienta de migraciones.
- Los tipos de contracts/types.ts se sincronizan a mano con openapi.yaml y se importan directamente
  (server usa extensión .js en los imports).
- Tests unitarios junto al código (*.test.ts[x]). Los E2E usan 1 worker y BD temporales
  creadas con tests/e2e/fixtures/*.mjs.

## Reglas
- Run the relevant tests before saying a task is done. Paste the result.
- Never change files in /contracts unless you are the architect.
- If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
- Small commits with clear messages; never commit failing tests.

## Fuentes bajo demanda (leer solo si la tarea lo requiere)
- API y formas de error: contracts/openapi.yaml
- Esquema SQLite: server/src/db.ts
- Config E2E y servidores: tests/e2e/playwright.config.ts
- Decisiones de UI: tasks/ui-decisions.md
- Criterios de aceptación: specs/<feature>.md
