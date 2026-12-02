# Testing

- **100% coverage** (statements, branches, functions, lines) of `src/**` and `packages/*/src/**`, merged across the unit, component and integration layers. `npm test` fails below it. Exclusions and inline ignore hints need an entry in `COVERAGE_EXCEPTIONS.md` with a reason (lint rule `tingbok/coverage-ignore-exception`). Prefer a test.
- **Layers** (`vitest.config.ts`, `playwright.config.ts`):

  | Layer | Files | Runs in |
  | --- | --- | --- |
  | unit | `*.test.ts` next to the code | Node |
  | component | `*.svelte.test.ts` | Chromium (Vitest browser mode) |
  | integration | `*.integration.test.ts`, `tests/integration/` | Node + PostgreSQL 19 |
  | multi-instance | `tests/multi-instance/` | several app instances on one database |
  | e2e | `tests/e2e/` | Playwright: Chromium; `@smoke` also in Firefox and WebKit; `@no-js` also without JavaScript |
  | visual | `tests/e2e/visual.test.ts` | Playwright project `visual`: screenshots of the gallery in CI's Playwright image (`npm run test:visual`; not coverage) |
  | tooling | `tests/tooling/` | lint and format setup, scripts (not in coverage) |

- **Write tests first** for logic-heavy code: the document format, recurrence, time zone resolution, outcome rules, hooks, permissions, the outbox and storage.
- **Deterministic:** inject the clock (`FakeClock` from `tests/helpers/clock.ts`), seed randomness, no external network.
- **Database:** `useTestDatabase()` from `tests/helpers/postgres.ts` gives each test file its own scratch database. Without `DB_NAME` set, a Testcontainers `postgres:19` is started; with it, the `DB_*` variables point at an external server (the user needs `CREATEDB`).
- **UI:** component tests check rendering, variants, keyboard, focus, events, both pointer modes (`forEachPointer`) and axe (`expectNoAxeViolations`). E2E tests use the `test` from `tests/e2e/test.ts` with `loginAs` and `expectAccessible`.
- **Shared state** (rate limits, jobs, caches, collaboration, publishing) gets a multi-instance test.
- **Confidentiality:** every new read path joins the confidentiality suite (see `confidentiality.md`).
- E2E and multi-instance tests are required per journey but do not count toward coverage.
- Follow the `write-tests` skill; run everything with `npm run verify` (the `run-verify` skill).
