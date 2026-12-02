# Tingbok

Read `CONTRIBUTE.md` before your first change: setup, conventions, testing and the Definition of Done. The rules in `.claude/rules/` apply to the paths they name; the skills in `.claude/skills/` show the steps for common changes.

**Ask first** (`.claude/rules/ask-first.md`, overrides everything): before resolving an open decision, deviating from the design or the task, acting on a contradicting fact, or choosing between two readings, stop and ask the project owner with options and a recommendation. Record the answer in `docs/decisions.md`.

**Verify:** `npm run verify` must pass before a pull request (typecheck, lint, format, tests at 100% coverage, build, e2e).

## Key commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server (start the database first: `docker compose -f docker-compose.dev.yml up -d`) |
| `npm run verify` | Everything CI checks |
| `npm test` | Unit, component and integration tests with the coverage gate |
| `npm run test:unit` / `test:component` / `test:integration` / `test:e2e` | One layer |
| `npm run test:visual` | Gallery screenshots in CI's Playwright image (Docker); `-- --update-snapshots` after a deliberate visual change |
| `npm run lint` / `format` / `check` | ESLint / Prettier / svelte-check |
| `npm run build` then `npm run config:check` | Validate a configuration without starting the app |

## Pull requests

- One branch and one pull request per task, branched from the current `master` and named `p<phase>-<n>-<slug>`.
- Commit in small logical steps, each message starting `P<phase>-<n>: `.
- Push the branch and open the pull request with `gh pr create --base master`. Wait for the checks (`gh pr checks --watch`), fix failures with further commits, and merge with `gh pr merge --merge --delete-branch` once every required check passes.
- Never push to `master`. Never force-push a branch with an open pull request, except to fix your own unreviewed commits. Never merge the "Release vX.Y.Z" pull request, and never run `release:cut` without `dry_run`: releases are cut only by the project owner.
