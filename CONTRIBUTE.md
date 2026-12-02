# Contributing to Tingbok

## Continuous integration

GitHub Actions runs `.github/workflows/ci.yml` on every pull request, on every push to `master` and on every pushed `v*` tag. Every job only reads the repository unless it states otherwise. The job names are fixed, because the branch ruleset refers to them.

| Stage | Job | What it does |
| --- | --- | --- |
| prepare | `install` | `npm ci`, cached in `node_modules` under a key from `package-lock.json` and `.node-version`. Every other job restores this cache. |
| check | `lint` | ESLint (including the banned-API rules), the Prettier format check and the tooling tests. |
| check | `typecheck` | `svelte-check` over the whole project. |
| check | `i18n-check` | Message completeness in English and German. |
| test | `test:unit` | Vitest unit tests. |
| test | `test:component` | Vitest component tests in Chromium, in the Playwright image. |
| test | `test:integration` | Vitest integration tests against a `postgres:19` service container. |
| test | `test:multi-instance` | Tests with several app instances on one database, against a `postgres:19` service container. |
| test | `test:e2e` | Playwright in the Playwright image, against the production build from `build:app`: Chromium, the smoke journeys in Firefox and WebKit, and the no-JavaScript journeys. |
| test | `coverage:gate` | Merges the coverage of the unit, component and integration jobs and fails below 100%. It uploads the Cobertura and JUnit reports as the `coverage` artifact and writes a summary table to the job summary. |
| build | `build:app` | `npm run build`, uploaded as the `app-build` artifact. |

### Branch ruleset

`master` is protected by a repository ruleset defined in `.github/rulesets/master.json`:

- Changes reach `master` only through a pull request, and the pull request is merged with a merge commit (squash and rebase are disabled).
- Every job listed above must pass before a pull request can be merged.
- `master` cannot be deleted or force-pushed.
- Repository admins can bypass the ruleset. The release workflow needs this to push its release commit with the `RELEASE_TOKEN` of an admin. Never use the bypass to merge a pull request with failing checks.

To create the ruleset (for example in a fork), or to update it after a change to the file:

```sh
# create
gh api -X POST repos/{owner}/{repo}/rulesets --input .github/rulesets/master.json
# update: look up the id first
gh api repos/{owner}/{repo}/rulesets --jq '.[] | select(.name == "master") | .id'
gh api -X PUT repos/{owner}/{repo}/rulesets/<id> --input .github/rulesets/master.json
```

When a job is added, renamed or removed, update `ci.yml`, the ruleset file and the table above in the same pull request, then apply the ruleset after the merge.
