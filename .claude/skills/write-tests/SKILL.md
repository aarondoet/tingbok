---
name: write-tests
description: Decide which test layers a change needs and write them with the project's helpers so that coverage stays at 100% and tests stay deterministic.
---

# Write tests

Read `.claude/rules/testing.md` first.

1. **Pick the layers:**
   - pure logic → unit test next to the file (`<file>.test.ts`);
   - anything touching the database → integration test (`<file>.integration.test.ts`) with `const db = await useTestDatabase();` from `tests/helpers/postgres.ts`;
   - Svelte components → component test (`<Name>.svelte.test.ts`) with `render` from `vitest-browser-svelte`, `expectNoAxeViolations` and `forEachPointer`;
   - shared state across instances → `tests/multi-instance/` (`multi-instance-test` skill);
   - a user journey → `tests/e2e/<journey>.test.ts`, importing `test`/`expect` from `./test.ts`; tag `@smoke` for the cross-browser smoke set and `@no-js` when it must work without JavaScript. Open a page with the `gotoHydrated(url)` fixture (not `page.goto`) before clicks or keys that need JavaScript: a click before hydration is a plain link or form post, or does nothing.
2. **Test first** for logic-heavy code; start with the failing case.
3. **Deterministic:** pass a clock (`new FakeClock("2026-03-29T00:30:00Z").now`), seed randomness, no network. Cover DST transitions for anything that schedules.
4. **Mock at the boundary only** (`vi.mock` for `$app/env/private` or an external client), never the code under test.
5. **Coverage:** run `npm test`. Every branch needs a test. An unreachable branch is a design smell: simplify the code instead of excluding it. A real exception needs an entry in `COVERAGE_EXCEPTIONS.md`.
6. Run the layer alone while iterating (`npm run test:unit -- <path>`, `npm run test:component`, `npm run test:integration`, `npx playwright test <file>`), then `npm run verify`.
