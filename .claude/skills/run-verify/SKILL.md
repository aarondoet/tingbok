---
name: run-verify
description: Run the full local verification (typecheck, lint, format, tooling tests, all test layers with the coverage gate, build and e2e) and interpret failures.
---

# Run verify

`npm run verify` runs, in order, and stops at the first failure:

1. `npm run check`: svelte-check (types).
2. `npm run lint`: ESLint with the banned-API rules.
3. `npm run format:check`: Prettier. Fix with `npm run format`.
4. `npm run test:tooling`: lint/format setup, CI and docs consistency tests.
5. `npm test`: unit, component and integration tests with the 100% coverage gate. Integration tests need Docker (Testcontainers) unless the `DB_*` variables point at a PostgreSQL 19 server.
6. `npm run size`: builds the app as it is shipped and checks the bundle budget of each page.
7. `npm run test:e2e`: builds, then runs Playwright (Chromium; Firefox and WebKit for `@smoke`; the `no-js` project).
8. `TINGBOK_VISUAL=1 playwright test --project=visual` (what `npm run test:visual` runs after its build): the `visual` project, screenshots of every gallery example.
9. The official plugins (`plugins/` and the fixture that stands in for one): `npm run official:check` runs before the tooling tests, `npm run official:test` (their own 100% gate) after `npm test`, and `npm run official:test:installed` last, because it replaces `build/` with a build made by the image builder. Do not run the tooling tests at the same time: one of them writes to `build/sdk`. Nor run a build beside `npm test`: a build with `TINGBOK_TEST_ROUTES=1` compiles the fixture languages into the message modules that the tests read.

Failures:

- **Coverage below 100%:** the report lists files and uncovered lines. Add tests; do not exclude.
- **Bundle budget:** `npm run size` lists what each page loads before it is interactive. Load a component with `lazy`, or split a module that brings a large library. Never raise the limit without asking.
- **Lint `no-restricted-*`:** a banned API; see `.claude/rules/code-style.md` for the allowed alternative.
- **The container with the test browsers did not start:** the component, e2e, matrix and visual tests need Docker (see "Test browsers" in `CONTRIBUTE.md`). `TINGBOK_LOCAL_BROWSER=1` uses the installed browsers, except for the visual tests.
- **Playwright browsers missing** (PDF rendering, or with `TINGBOK_LOCAL_BROWSER=1`): `npx playwright install chromium firefox webkit`.
- **Visual check fails:** open the diff in `test-results/` (`*-diff.png`). An unintended change is a bug. A deliberate one: refresh the baselines with `npm run test:visual -- --update-snapshots`, look at the changed images and commit them. Never create baselines outside the Docker image.
- **Port 4173 in use:** an old server; Playwright reuses an existing one locally, so stop it if it runs old code.

CI runs the same steps as separate jobs (see `CONTRIBUTE.md`). A pull request merges only when all of them pass.
