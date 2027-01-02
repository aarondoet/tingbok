# Testing

- **100% coverage** (statements, branches, functions, lines) of `src/**` and `packages/*/src/**`, merged across the unit, component and integration layers. `npm test` fails below it. Exclusions and inline ignore hints need an entry in `COVERAGE_EXCEPTIONS.md` with a reason (lint rule `tingbok/coverage-ignore-exception`). Prefer a test.
- **Official plugins** (`plugins/`) are not in the default build and have a 100% gate of their own: `npm run official:test`; their multi-instance and e2e tests run on a build made by the image builder (`npm run official:test:installed`). See "Official plugins" in `CONTRIBUTE.md`.
- **Layers** (`vitest.config.ts`, `playwright.config.ts`):

  | Layer | Files | Runs in |
  | --- | --- | --- |
  | unit | `*.test.ts` next to the code | Node |
  | fuzz | `tests/collab/` (unit project) | Node: seeded convergence runs of the visual↔source bridge, 500 in `npm test`, 10 000 nightly (`npm run test:fuzz`) |
  | component | `*.svelte.test.ts` | Chromium (Vitest browser mode) |
  | integration | `*.integration.test.ts`, `tests/integration/` | Node + PostgreSQL 19 |
  | multi-instance | `tests/multi-instance/` | several app instances on one database |
  | load | `tests/load/` | several app instances under load, with the time budgets: `npm run test:load`, nightly in CI (not coverage, not `verify`) |
  | idp | `tests/idp/` | Node + a real identity provider (Keycloak) in a container: `npm run test:idp-keycloak`, nightly in CI (not coverage, not `verify`) |
  | e2e | `tests/e2e/` | Playwright: Chromium; `@smoke` also in Firefox and WebKit; `@no-js` also without JavaScript |
  | visual | `tests/e2e/visual.test.ts` | Playwright project `visual`: screenshots of the gallery in CI's Playwright image (`npm run test:visual`; not coverage) |
  | tooling | `tests/tooling/` | lint and format setup, scripts (not in coverage) |

- **Write tests first** for logic-heavy code: the document format, recurrence, time zone resolution, outcome rules, hooks, permissions, the outbox and storage.
- **No container during browser tests:** the component layer runs first (`sequence.groupOrder` in `vitest.config.ts`), because starting a Docker container makes Chromium cancel its in-flight requests. Start containers only in the other layers. CI relies on this order.
- **Local browser runs use browsers in a container** with a network of its own (`tests/helpers/isolated-browser.ts`), so containers starting or stopping on the machine cannot fail them. `TINGBOK_LOCAL_BROWSER=1` uses the installed browsers (`--headed`, `--ui`). `download.path()` does not work there: use `saveAs` or `createReadStream`.
- **Deterministic:** inject the clock (`FakeClock` from `tests/helpers/clock.ts`), seed randomness, no external network.
- **Temporary files** go under `os.tmpdir()`, never a fixed path such as `/tmp`: each Vitest run has a folder of its own there and deletes it at the end (`tests/helpers/run-folder.ts`, in every project's `globalSetup`).
- **Database:** `useTestDatabase()` from `tests/helpers/postgres.ts` gives each test file its own scratch database. Without `DB_NAME` set, a Testcontainers `postgres:19` is started; with it, the `DB_*` variables point at an external server (the user needs `CREATEDB`).
- **UI:** component tests check rendering, variants, keyboard, focus, events, both pointer modes (`forEachPointer`) and axe (`expectNoAxeViolations`). E2E tests use the `test` from `tests/e2e/test.ts` with `loginAs`, `expectAccessible` and `gotoHydrated` (wait for hydration before using JavaScript behaviour).
- **Shared state** (rate limits, jobs, caches, collaboration, publishing) gets a multi-instance test.
- **Confidentiality:** every new read path joins the confidentiality suite (see `confidentiality.md`).
- E2E and multi-instance tests are required per journey but do not count toward coverage.
- Follow the `write-tests` skill; run everything with `npm run verify` (the `run-verify` skill).
