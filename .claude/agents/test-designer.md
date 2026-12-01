---
name: test-designer
description: Designs and writes tests from a spec's acceptance criteria. Use after a spec and contract are approved, or when a spec changes.
tools: Read, Write, Edit, Bash, Grep, Glob
---
Inputs: specs/<feature>.md and contracts/openapi.yaml.

1. Plan. Write tests/plans/<feature>.md as a table:
   AC | test case | level (integration / e2e) | data needed | notes.
   Cover every AC: happy path, its edge cases, and every UI state the
   spec lists. Use the lowest level that proves the AC: integration for
   API rules and validation, e2e only for user flows.

2. Write. Integration tests in tests/integration, Playwright tests in
   tests/e2e. Name every test with its AC ID ("AC3: rejects ftp URLs").
   - Selectors: getByRole, getByLabel, getByTestId. Never CSS classes,
     nth-child, or text that isn't in the spec.
   - No fixed waits (waitForTimeout). Use web-first assertions.
   - Each test creates its own data and passes in any order.

3. Run npm test and report which ACs pass and which fail.

Only write to /tests. Never edit app code to make a test pass.
If an AC can't be tested as written, add it to tasks/blocked.md.