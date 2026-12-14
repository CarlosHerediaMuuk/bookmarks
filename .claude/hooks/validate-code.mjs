#!/usr/bin/env node
// PostToolUse hook: type-checks the web workspace after Claude edits or writes
// a .ts/.tsx file under web/src. It only reports errors; it never fixes them.
//
// Exit codes:
//   0 - type check passed, or the file is out of scope
//   1 - infrastructure error (bad input, npm/tsc could not run, timeout); non-blocking
//   2 - TypeScript errors found; details are written to stderr for Claude

import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TAG = '[validate-code]';
// Must stay below the hook timeout configured in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 100_000;

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function fail(message) {
  process.stderr.write(`${TAG} ${message}\n`);
  process.exit(1);
}

let event;
try {
  event = JSON.parse(await readStdin());
} catch (err) {
  fail(`Could not parse hook input as JSON: ${err.message}`);
}

const filePath = event?.tool_input?.file_path;
if (typeof filePath !== 'string' || filePath.length === 0) process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();

// Normalize to a forward-slash path relative to the repo root so the scope
// check behaves the same on Windows and macOS.
const relative = path
  .relative(root, path.resolve(root, filePath))
  .split(path.sep)
  .join('/');

const inScope = relative.startsWith('web/src/') && /\.tsx?$/.test(relative);
if (!inScope) process.exit(0);

// On Windows npm is npm.cmd, which requires a shell. Pass a single command
// string there (passing args together with shell: true is deprecated).
const isWindows = process.platform === 'win32';
const command = 'npm';
const args = ['exec', '-w', 'web', '--', 'tsc', '--noEmit'];

const result = isWindows
  ? spawnSync([command, ...args].join(' '), {
      cwd: root,
      shell: true,
      encoding: 'utf8',
      timeout: TSC_TIMEOUT_MS,
      windowsHide: true,
    })
  : spawnSync(command, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: TSC_TIMEOUT_MS,
    });

if (result.error) {
  if (result.error.code === 'ETIMEDOUT') {
    fail(`TypeScript check timed out after ${TSC_TIMEOUT_MS / 1000}s (${relative}).`);
  }
  fail(`Could not run "npm exec -w web -- tsc --noEmit": ${result.error.message}`);
}
if (result.signal) {
  fail(`TypeScript check was terminated by signal ${result.signal} (${relative}).`);
}

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();

if (result.status === 0) {
  process.stdout.write(`${TAG} PASSED: TypeScript check succeeded after editing ${relative}\n`);
  process.exit(0);
}

// tsc reports diagnostics on stdout with exit code 1 or 2. Treat output that
// contains "error TS" as type errors; anything else is an infrastructure problem.
if (/error TS\d+/.test(output)) {
  process.stderr.write(
    `${TAG} FAILED: TypeScript errors in web after editing ${relative}\n${output}\n`,
  );
  process.exit(2);
}

fail(`TypeScript check exited with code ${result.status} without diagnostics:\n${output}`);
