# Decisions

This file records every decision the project owner has made about open questions, with its date. Each entry states the question, the decision and its consequences in full, so it can be read without other material. Architectural decisions also have an ADR in `docs/adr/`.

Questions that are still open are listed at the end with the task they block. They are asked when that task is reached, never decided silently.

## Process

### Default branch is `master` (2026-12-02)

- **Question:** what is the repository's default branch called?
- **Decision:** `master`.
- **Consequences:** CI triggers, the branch ruleset, pull request bases (`gh pr create --base master`) and release workflows all target `master`. Wherever project documentation says "default branch", it means `master`.

### The implementing agent pushes, opens and merges task pull requests (2026-12-02)

- **Question:** may the implementing agent push to GitHub?
- **Decision:** yes, in this repository. Every task is done on its own branch (`p<phase>-<n>-<short-slug>`), pushed, and opened as a pull request against `master` with `gh`. Once every required check is green, the agent merges it with a merge commit (never squash or rebase).
- **Consequences:** the agent never pushes to `master` directly and never force-pushes a branch whose pull request is open, except to fix its own unreviewed commits. It never merges the "Release vX.Y.Z" pull request and never runs `release:cut` without `dry_run`. Releases are cut only by the project owner.

### The owner pushes the bootstrap commit (2026-12-02)

- **Question:** the remote is empty, so pull requests have no base branch yet. How does the first commit reach `master`?
- **Decision:** the agent makes the first commit (this file) locally on `master`, and the project owner pushes it with `git push -u origin master`.
- **Consequences:** all later work goes through task branches and pull requests.

### The repository is public and `master` is protected by a ruleset (2026-12-02)

- **Question:** rulesets on private repositories need a paid GitHub plan. How is `master` protected?
- **Decision:** the owner made the repository public. A repository ruleset, kept in `.github/rulesets/master.json`, requires every CI job and a pull request for every change to `master`, allows only merge commits, and forbids deleting or force-pushing `master`. Repository admins can bypass it.
- **Consequences:** a pull request with a failing check cannot be merged. The admin bypass exists so that the release workflow can push its release commit with an admin's `RELEASE_TOKEN`. Nobody uses it to merge a pull request with failing checks. CI minutes are free for the public repository.

### One ADR per architectural decision, D1 to D19 (2026-12-02)

- **Question:** the architectural decisions made before implementation (D1 to D19) are recorded in ADRs. Do the two later ones, the in-repo MessageFormat 2 compiler (D18) and SEO in core (D19), get ADRs now as well?
- **Decision:** yes, all nineteen: ADRs 0003 to 0021.
- **Consequences:** every architectural decision has a self-contained ADR in `docs/adr/` from the start.

### The remote-function skill is proven once the server foundation exists (2026-12-02)

- **Question:** the `add-remote-function` skill should lead a fresh agent to a passing, fully covered remote function. Its template needs the permission check, the transaction helper and a test helper that calls remote functions (SvelteKit has no public one), and none of these exist yet.
- **Decision:** the skill is written now against the final conventions. It is proven end to end, and corrected where needed, when the remote-function infrastructure is built.
- **Consequences:** until then the skill tells agents to stop and ask if a helper it names is missing.

## Release pipeline

### Q10: release trigger, both flows with the Release PR as default (2026-12-02)

- **Question:** should a release be cut through a Release PR, a one-click workflow, or both?
- **Decision:** both.
  - Flow A, the default: Changesets keeps a "Release vX.Y.Z" pull request up to date, and merging it tags and publishes the release.
  - Flow B: the `release:cut` workflow (`workflow_dispatch`, inputs `bump_override` and `dry_run`) cuts a release immediately.
- **Consequences:** both flows share one `concurrency` group (`release`) and the same tag, publish and GitHub Release jobs, so they cannot race and they produce identical results. Only the owner merges the Release PR or runs `release:cut` for real.

### Q11: GitHub-hosted runners, amd64 images only (2026-12-02)

- **Question:** which runners does CI use, and which image platforms are built?
- **Decision:** GitHub-hosted `ubuntu-latest` runners. Images are built for `linux/amd64` only.
- **Consequences:** builds need no QEMU and no multi-arch manifests. Adding `linux/arm64` later means adding a Buildx platform and checking the native dependencies (Chromium, fonts) on arm64.

### Q17: no pre-release channel in v1 (2026-12-02)

- **Question:** should pre-release tags such as `v1.2.0-rc.1` be supported?
- **Decision:** not in v1. Only stable semver releases are cut.
- **Consequences:** Changesets pre mode is not used. Every release moves the `X.Y.Z`, `X.Y`, `X` and `latest` image tags.

### Release setup: token, tag ruleset, edge images and upgrade notes (2026-12-02)

- **Questions:** what do the release jobs do until the `RELEASE_TOKEN` secret exists? Are `v*` tags protected by a ruleset now? May every push to `master` publish `edge` images? Where do `Upgrade:` paragraphs appear in the changelog?
- **Decisions:**
  - Without `RELEASE_TOKEN`, `release:pr` and `release:tag` log a notice and skip, and `release:cut` works only as a dry run. The owner creates the token when releases start.
  - A tag ruleset (`.github/rulesets/tags.json`) lets only repository admins create, move or delete `v*` tags. It was created right away.
  - Every push to `master` publishes `edge` and `sha-<short>` to GHCR from now on.
  - A version's `Upgrade:` paragraphs are collected into an "Upgrade notes" section at the top of its changelog section, before Major, Minor and Patch changes.
- **Consequences:** merging changesets does not yet open Release pull requests. The image package becomes visible after the first push to `master`. Operators read what they must do before what changed.

### The root package is its own workspace (2026-12-02)

- **Question:** Changesets versions only workspace packages, and treats a root that declares `workspaces` as a monorepo root that it never versions. How is the app's version, in the root `package.json`, released?
- **Finding:** listing the root itself as a workspace (`"workspaces": [".", "packages/*"]`) is accepted by npm, and Changesets then versions it like any package.
- **Decision:** the root is listed as a workspace.
- **Consequences:** `npm run changeset` offers `tingbok` (and later the plugin SDK). npm links the root into `node_modules/tingbok`, which tools ignore with the rest of `node_modules`.

### Image scanning and SBOM with Trivy (2026-12-02)

- **Question:** which tool scans images for vulnerabilities and generates the SBOM, and what fails the scan?
- **Decision:** Trivy does both. The scan fails on vulnerabilities of severity HIGH or CRITICAL that have a fixed version available. The SBOM is CycloneDX.
- **Consequences:** a vulnerability without a fix does not block CI. It shows up in the scan report and is fixed when a fixed version exists.

### Release flows are verified by dry runs only (2026-12-02)

- **Question:** the release flows (Release PR and `release:cut`) could be proven with real releases, either in a sandbox repository or in this one. That leaves tags, GitHub Releases and images behind.
- **Decision:** no real test releases. The release workflows are verified with their `dry_run` mode, and the first real release is the first real version.
- **Consequences:** the parts that only a real run exercises are first exercised by the first real release: pushing tags with `RELEASE_TOKEN`, the tag-triggered publish, the GitHub Release, and the immutability check against an existing tag. The owner watches that run.

### The slim image is a build target, not published (2026-12-02)

- **Question:** the image has a default variant (Chromium and fonts for PDF export) and a slim variant without PDF. Is the slim variant published?
- **Decision:** no. `docker build --target slim .` builds it, and the hosting documentation describes it. CI builds, scans and publishes only the default image.
- **Consequences:** one set of image tags. Operators who want the slim image build it themselves.

## Build

### Q16: custom server entry with a registered upgrade handler, bundled by a Vite SSR build (2026-12-02)

- **Question:** the custom Node server entry (`server/index.ts`, which wraps the adapter-node handler and hosts the WebSocket upgrade) must be bundled for production, either as an additional Vite SSR entry or by a separate bundler step after `vite build`. Which one?
- **Finding:** both work. But if the entry imports app code from `src/lib`, either way bundles a second copy of those modules next to SvelteKit's server bundle (a second database pool, a second plugin registry).
- **Decision:**
  - The collaboration code lives inside SvelteKit's server bundle, and `hooks.server.ts` registers its upgrade function in `init()` on a global symbol.
  - `server/index.ts` only wires `node:http`, adapter-node's `handler` and that function. It imports nothing from `src/lib`, and a second, small Vite SSR build bundles it.
  - In development, a Vite plugin forwards `/collab` upgrades to the same module through Vite's SSR module runner.
- **Consequences:** one module instance per process in production and in development; no extra bundler. Details in ADR 0002.

### Origin from `PUBLIC_URL` (2026-12-02)

- **Question:** contrary to what was assumed, adapter-node 6 still reads the `ORIGIN` variable at runtime. `kit.paths.origin` is a build-time setting that would bake one deployment's URL into the shared image. How is the app's public origin configured?
- **Decision:** the validated `PUBLIC_URL` setting in the config module is handed to adapter-node as its origin by the server entry. `kit.paths.origin` is never set.
- **Consequences:** one image serves any deployment. CSRF checks for forms and remote functions use `PUBLIC_URL`. The hosting documentation explains `PUBLIC_URL` and the reverse-proxy setup (WebSocket upgrade forwarding) instead of `paths.origin`.

### Node.js 26.14.0 (2026-12-02)

- **Question:** which exact Node.js version is pinned?
- **Decision:** 26.14.0, the current release of the Node 26 LTS line. It matches the `node:26-slim` image.
- **Consequences:** `.node-version` is `26.14.0` and `engines.node` is `^26.14.0`. Development machines use 26.14.0 or a later 26.x.

### App version from `package.json`, overridable by `APP_VERSION` (2026-12-02)

- **Question:** where does the version reported by `/healthz` come from?
- **Decision:** the root `package.json` has a `version` (starting at `0.0.0`), which the release flow bumps. The build inlines it. At runtime, an optional `APP_VERSION` variable (for example the image tag or git SHA) overrides it.
- **Consequences:** development and production builds report a version without any setup, and images can report exactly what they were built from.

### Configuration: formats in `src/env.ts`, requirements in the config module (2026-12-02)

- **Question:** where are environment variables validated?
- **Finding:** SvelteKit validates the variables declared in `src/env.ts` when the app starts, and also against the build environment while it analyses the build. A required variable there would make every build, including the image build, need runtime configuration.
- **Decision:**
  - `src/env.ts` declares every variable with its format and default, and none of them is required. SvelteKit loads them, including from `.env.development` in development.
  - `src/lib/server/config.ts` checks the required variables, resolves secrets, derives the database TLS options and logs warnings. `hooks.server.ts` calls it from `init()`, and the command-line entries (`config:check`, `migrate`) call it as well.
  - An invalid configuration ends the process with a plain-text list of every problem.
- **Consequences:** the image builds without configuration. One module decides what the app runs with, and `config:check` uses the same code as the app.

### `SETTINGS_ENCRYPTION_KEY` is 32 random bytes in base64 (2026-12-02)

- **Question:** what format does the key for secrets stored in settings have?
- **Decision:** the base64 encoding of exactly 32 bytes, generated with `openssl rand -base64 32`. It is the AES-256-GCM key itself. Other keys, such as the passwords of plugin database roles, are derived from it with HKDF.
- **Consequences:** the app refuses to start with a key of any other length or encoding. The key must be kept: a different key makes stored secrets unreadable.

### An empty or unusable system time zone counts as UTC (2026-12-02)

- **Question:** with `TZ` set to an empty string, Node reports the system zone as `Etc/Unknown`. What is the instance zone then?
- **Decision:** an empty `TZ` counts as unset. A system zone that is not a usable IANA zone counts as UTC. The compose files never pass an empty `TZ`.
- **Consequences:** the instance zone is always a valid zone, and the startup log says where it came from.

### Caddy as the round-robin proxy of the multi-instance example (2026-12-02)

- **Question:** which reverse proxy balances the two instances in `docker-compose.replicas.yml`?
- **Decision:** Caddy (`caddy:2.11`), configured in `deploy/Caddyfile` with `lb_policy round_robin` and health checks on `/healthz`.
- **Consequences:** WebSocket upgrades are forwarded without extra configuration. The hosting documentation can show the same few lines for a real deployment.

### A placeholder `migrate` command until the database layer exists (2026-12-02)

- **Question:** the multi-instance compose file runs a one-off `migrate` service before the instances start, but there are no migrations yet.
- **Decision:** `node build/migrate.js` exists now. It validates the configuration and reports that there is nothing to apply. The database layer replaces its body with the real, advisory-locked migration run.
- **Consequences:** the compose files, the service ordering (`service_completed_successfully`) and the image are final already.

### The mock OIDC compose service arrives with the mock provider (2026-12-02)

- **Question:** the compose files need a `mock-oidc` service (in `docker-compose.dev.yml`, and as a `mock-oidc` profile in the others), but the mock provider does not exist yet.
- **Decision:** the service is added together with the mock provider, not before.
- **Consequences:** no placeholder service. Until then, development and the compose files run without sign-in.

### The app-side sign-in checks of the mock provider move to authentication (2026-12-02)

- **Question:** the mock OIDC provider task also asks for a working `loginAs` e2e fixture, for "a fresh clone runs `npm run dev` and signs in as a seeded user", and for OIDC defaults in `.env.development`. The app has no sign-in and no OIDC settings until authentication (better-auth) is built.
- **Decision:** the mock task delivers the provider, `upsertMockUser` and e2e tests that drive the mock's own flow. `loginAs`, the app-level sign-in check and the `.env.development` OIDC defaults (with the configuration variables that read them) become acceptance criteria of the authentication task.
- **Consequences:** until then `loginAs` throws a clear error, and `npm run dev` starts the mock without the app using it. better-auth's flow against the mock is verified by the stack spike (ADR 0001).

### The compose mock provider runs from the checkout (2026-12-02)

- **Question:** how the `mock-oidc` compose service runs the mock, which must never be in the app image.
- **Decision:** the service uses the same pinned `node:26-slim` image as the Dockerfile, mounts `tools/mock-oidc` read-only and runs `node src/cli.ts`. Its signing key lives in a named volume. There is no separate Dockerfile.
- **Consequences:** the service works only from a checkout, which fits its use (development, CI and trying Tingbok from zero). No second image needs building or scanning. CI checks that neither the app build nor the image contains mock code.

### The coverage gate runs all test layers in one Vitest run (2026-12-02)

- **Question:** the `coverage:gate` job merged the blob reports of the unit, component and integration jobs. With P1-5's `Combobox`, the merged report counted a few statements as uncovered that `npm test` (one run of all layers) covers: the server build (server rendering in the unit layer) and the browser build (component layer) map them to slightly different source locations, and the blob merge keeps both. Merging a combined unit and component report with the integration report miscounted too. How should the gate work?
- **Decision:** `coverage:gate` runs `npm test` itself, in one Vitest run with a PostgreSQL service and Chromium, exactly like local verification. The layer jobs keep running for fast feedback and their JUnit reports, without coverage. The required check names stay the same. The `COVERAGE_LAYER` switch for the component job is gone with the merge.
- **Consequences:** the unit, component and integration tests run twice in CI (about a minute of runner time more). A passing `npm run verify` and a passing gate now agree.

## Phase 1

### The plugin SDK is called `@tingbok/plugin-sdk` (2026-12-02)

- **Question:** the design left the SDK's package scope open. Its import paths (`…/time`, `…/ui`, later `…/i18n` and `…/testing`) are public plugin API. Which name does it get?
- **Decision:** `@tingbok/plugin-sdk`.
- **Consequences:** core and plugins import `@tingbok/plugin-sdk/time`, `@tingbok/plugin-sdk/ui` and so on. The package is not published to a registry in v1 (see Q15), so the npm scope does not need to exist yet. The package is marked `private` so that it cannot be published by accident.

### Temporal values through remote functions: transport unit tests plus one e2e round trip (2026-12-02)

- **Question:** the time layer must prove that every Temporal type crosses a remote function. SvelteKit has no public helper that calls remote functions from tests, and the project's own helper comes with the remote-function infrastructure.
- **Decision:** unit tests send every type, including Europe/Berlin DST edge values, through the `transport` hook with devalue, which is what remote functions use. One e2e test calls a real remote `query` from the browser on a test-only page.
- **Consequences:** both the serialisation and a real HTTP round trip are covered before the remote-function infrastructure exists.

### Test-only routes exist only in development and e2e builds (2026-12-02)

- **Question:** e2e tests run against the production build, so a test-only page or remote function cannot simply be left out of "the production build". The component gallery needs the same thing. Remote functions are exposed wherever their file lives, so the gate has to be in the code.
- **Decision:** a build-time flag. Builds made with `TINGBOK_TEST_ROUTES=1` contain the test-only routes under `src/routes/(test)/`. `npm run test:e2e` and CI's `build:app` (whose artefact only the e2e tests use) set it. Every other build, the Docker image included, compiles them to a plain 404 and folds their code away. In development they are always on. `scripts/check-no-test-routes.ts` checks the image's files in CI, next to the mock check.
- **Consequences:** e2e tests can use test endpoints while the image has none of their code. The gallery (`/dev/components`) uses the same flag. Test-only routes are excluded from coverage (listed in `COVERAGE_EXCEPTIONS.md`), being test code themselves.

### Per-locale message loading is built together with the first i18n tasks (2026-12-02)

- **Question:** the owner asked for the first Phase 1 tasks up to the primitives; per-locale message loading sits between the i18n compiler and the theme in the plan's order. Is it part of the batch?
- **Decision:** yes, in the plan's order: time layer, i18n compiler and runtime, per-locale loading, theme, primitives.
- **Consequences:** none beyond the plan's order.

### The signed-in user's language: a seam now, the checks with authentication (2026-12-02)

- **Question:** the locale strategy puts a signed-in user's saved language first, and the language picker writes that setting for signed-in users. Users, sessions and the database layer do not exist yet.
- **Decision:** the locale strategy already reads an optional `locals.user.locale` (unit-tested with a stubbed user), and the picker works for anonymous visitors through the cookie. The end-to-end check that a signed-in user gets the server-rendered page in their saved language, and the picker writing the user's setting, become acceptance criteria of authentication and the user language setting.
- **Consequences:** once sessions exist, `locals.user` is filled before the locale strategy runs and the signed-in behaviour works without changes to the strategy.

### The language picker is a remote form without a permission check until the permission helper exists (2026-12-02)

- **Question:** the picker must be a plain form post that works without JavaScript. Remote functions need a permission check through `requirePermission()`, which arrives with the remote-function infrastructure.
- **Decision:** the picker is the remote `form` `setLocale` (`src/lib/remote/locale.remote.ts` with its schema) now. It only sets a cookie and anyone may use it, so it has no permission check until `requirePermission()` exists; then it gets one with a rule that allows everyone.
- **Consequences:** the remote-function infrastructure task adds that check. Until then this is the one remote function without one.

### A French test-only message source in e2e builds (2026-12-02)

- **Question:** per-locale message loading must be shown with a source that provides French: a French page loads only the French and English message files. Plugin message sources only arrive with the plugin runtime.
- **Decision:** a fixture catalogue (`tests/fixtures/i18n/sources/fr`) is compiled in as an extra, active source only in builds made with `TINGBOK_TEST_ROUTES=1`, like the test-only routes. Development, unit tests, production builds and the image never contain it.
- **Consequences:** e2e builds offer French in the language picker with partial coverage. The plugin runtime later replaces this with real plugin sources.

### Switching the language loads the page anew (2026-12-02)

- **Question:** with per-locale loading the browser holds message texts only for the current locale and its fallbacks. What happens when someone switches the language while JavaScript is on?
- **Decision:** the page is loaded anew, rendered by the server in the new language. The language picker is therefore a native form post (the remote form's method and action, without client-side handling), with or without JavaScript.
- **Consequences:** one full page load per switch; the page never shows mixed languages. The picker validates on the server only, which is enough for a list of fixed choices.

### Gallery examples beside the components, with demo text (2026-12-02)

- **Question:** the component tasks deliver "gallery entries" before the gallery route exists, and the entries need demo text, which the no-hard-coded-text lint rule forbids.
- **Decisions:**
  - Each component (or component family) gets a `<Name>.example.svelte` beside it that shows all its variants. The component tests render the examples, and the dev-only gallery route lists them once it exists.
  - The rule `tingbok/no-svelte-raw-text` is off for `*.example.svelte` only: dev-only demo content that users never see and that is never translated.
- **Consequences:** the SDK's packed tarball leaves the example files out. All other components still take every text from messages. Test fixtures (`tests/**/*.svelte`, such as the harnesses component tests render) are exempt from the rule for the same reason.

### Overlays on the native platform: `<dialog>`, `popover` and CSS anchor positioning (2026-12-02)

- **Question:** popovers, dropdowns, tooltips, the combobox list and the date picker's calendar open a layer next to their trigger. Position them with a library (`@floating-ui/dom`) or with the platform?
- **Decision:** the platform. Modal and Drawer use `<dialog>` with `showModal()` (Esc, inert background, focus inside); the other layers use the `popover` attribute and CSS anchor positioning with `position-try-fallbacks`. No positioning dependency.
- **Consequences:** buttons with `popovertarget` open a dropdown or popover even without JavaScript. The layers live in the top layer, so no container clips them. It needs browsers with anchor positioning (current Chromium, Firefox and WebKit have it; checked on the test browsers). Tooltips do not use interest invokers, which only Chromium has.

### Combobox: single and multiple choice, filtering and asynchronous options (2026-12-02)

- **Question:** the design says to define only what is used. How much does the first `Combobox` do?
- **Decision:** more than the first feature needs: single or multiple choice, options filtered as one types, and options loaded asynchronously from a search function. No free text.
- **Consequences:** features such as assignee and tag pickers can use it directly. It sends its value through hidden inputs, so it works inside ordinary and remote forms.

### Confirmations need JavaScript; without it the action runs unconfirmed (2026-12-02)

- **Question:** the design asked for a server-rendered confirmation page where a flow with a critical action must work without JavaScript. Should such pages be built, and how is `ConfirmDialog` attached to forms?
- **Decision:** confirmations are JavaScript only. Without JavaScript a form with a critical action is sent straight away and the action runs without confirmation; there are no confirmation pages. `@aarondoet/svelte-enhanced-form` (now on npm) attaches `ConfirmDialog`: the `confirmation` snippet of its `Form` for remote forms, and `requestConfirmation(snippet, data)` for actions without a form, both rendered by `Confirmations` in the root layout. `ConfirmDialog` is shaped for these snippets (it opens when rendered and reports through `onconfirm`/`onabort`). The SDK re-exports the package's API unchanged (`Form`, `Confirmations`, `requestConfirmation`, `goto` and its types), so plugins reach it through `@tingbok/plugin-sdk/ui`; the in-repo stand-in planned until the package was installable was dropped before it merged.
- **Consequences:** every critical action still uses `ConfirmDialog` when JavaScript runs, and the server checks every action regardless. The package is a devDependency (Vite bundles it) and a peer dependency of the SDK. Its unsaved-changes guard (`unsaved` snippet, `goto`) comes with `Form` and is available to features that need it.

### Date and time pickers: a text field with a calendar or a time list (2026-12-02)

- **Question:** should `DatePicker` and `TimePicker` wrap the native `<input type="date|time">`, or be our own text field with a calendar and a time list?
- **Decisions:**
  - Our own: a text field that shows and takes the value in the locale's short numeric format (German `24.12.2026`, English `12/24/2026`; times `14:30` or `2:30 PM`). ISO input is accepted too. A button opens a calendar grid in a popover (the ARIA date picker dialog: arrow keys, Page Up/Down, Home/End). `TimePicker` offers a list of times at a set step.
  - A hidden input submits the ISO value (`2026-12-24`, `14:30`) under `name`. Server-rendered and without JavaScript, the visible field is a plain text field with the ISO value under `name`.
  - Month and weekday names come from core messages. To make that possible, `:date` and `:datetime` accept the MessageFormat 2 field options (`weekday`, `year`, `month`, `day`, and for `:datetime` also `hour` and `minute`). The first day of the week is a translatable core message (`ui_date_picker_first_day`, ISO weekday number).
  - On days with a time zone transition: `TimePicker` takes an optional `date` and `timeZone`. A time that does not exist is accepted with a hint naming the time it becomes (Temporal's `compatible` rule). An ambiguous time is accepted with a hint that the first occurrence counts. The value stays a wall-clock `PlainTime`.
- **Consequences:** the pickers look the same in every browser and follow the app's locale, not the browser's. The SDK still imports no host internal: names come from messages and the locale from the message system.

### DataTable: columns, sorting links, selection by form checkboxes, a footer (2026-12-02)

- **Question:** what does `DataTable` do beyond the table primitives?
- **Decisions:**
  - Typed column definitions (header, cell snippet, alignment) over an array of rows, a caption, an empty-state snippet, and horizontal scrolling on narrow screens.
  - Sortable column headers are real links (`sortHref(column, direction)`) with `aria-sort`, so the server sorts and sorting works without JavaScript.
  - Row selection: each row has a real checkbox (`name`, with the row's key as value), so a surrounding form sends the selection without JavaScript. `selected` is a bindable array of keys. The select-all checkbox (with the mixed state) needs JavaScript and is hidden without it. Checkbox labels come from `rowLabel(row)`.
  - A footer snippet, for `Pagination`.

### Pagination: numbered real links (2026-12-02)

- **Question:** which pagination style?
- **Decision:** Previous, the first page, an ellipsis, a window around the current page, an ellipsis, the last page, Next. Every page is a real link from `href(page)`. The current page carries `aria-current="page"`. At the ends, Previous and Next are shown disabled, not as links. Labels come from core messages.
- **Consequences:** works without JavaScript and suits page-number queries. Cursor-based lists would need another variant when a feature needs one.

### Shell on small screens: a `<details>` menu (2026-12-02)

- **Question:** how do `AppShell`, `Navbar` and `Sidebar` fit small screens when navigation must work without JavaScript?
- **Decision:** below the `md` breakpoint, the navbar's links and the sidebar collapse behind a `<details>`/`<summary>` "Menu" disclosure, which opens without JavaScript. Every item is a real link. On wider screens the navbar runs across the top and the sidebar is a column beside the main content. The parts are filled through snippets (brand, navigation items, user area, sidebar content). The plugin slots `nav.main` and `nav.user` are connected when the plugin system exists.

### Visual baselines come from CI's Playwright image (2026-12-02)

- **Question:** the gallery's screenshots depend on the system fonts, which differ between a developer's machine and CI's Playwright image. Where do the committed baselines come from, and where does the visual check run?
- **Decision:** from CI's Playwright image (the `test:e2e` job's container). The visual tests are their own Playwright project, `visual`, which exists in CI and for `npm run test:visual`. That command runs the browser in the same image through Docker (`playwright run-server` on the host network) while the app and the test runner stay on the machine; `npm run verify` runs it too. Baselines are refreshed with `npm run test:visual -- --update-snapshots`. Because both sides use one browser build and its fonts, the comparison's colour tolerance is tight (`threshold: 0.02`).
- **Consequences:** `npm run verify` needs Docker (the integration tests already do) and host networking (Docker on Linux; Docker Desktop needs it switched on). The app keeps its system fonts.

### The gallery shows the SDK's components and the smaller shell parts (2026-12-02)

- **Question:** the gallery renders every component. The host's shell components had no gallery examples, and `AppShell` is a whole page frame with its own `<main>` and landmarks.
- **Decision:** the gallery lists every `*.example.svelte` of the SDK's core components and of the shell components `Navbar`, `Sidebar`, `ThemeToggle` and `LanguagePicker`. `AppShell` has no example: it frames every page from P1-9 on, where the e2e axe tests check it.
- **Consequences:** a new shell component gets an example beside it in `src/lib/components`. An example may not repeat a landmark another example has (for instance a second navigation named "Main"); the gallery's axe sweep fails if it does.

### The gallery is absent from production builds (2026-12-02)

- **Question:** how is it shown that `/dev/components` is not in the production build?
- **Decision:** the gallery's load function loads the examples only behind `__TEST_ROUTES__` and carries the `tingbok-test-route` marker, so a build without test routes contains neither the examples nor the marker, and the route answers 404. The existing image check (`scripts/check-no-test-routes.ts` in `build:image`) proves it for the image, and a unit test covers the 404.
- **Consequences:** no extra production build in the local tests.

### A deliberate style change must fail the visual check, tested automatically (2026-12-02)

- **Question:** prove the visual check catches a style change by hand once, or with a test?
- **Decision:** a test. It changes the Button example's colour with an injected style and expects the comparison with the committed baseline to fail. It is skipped while baselines are updated, so it never writes one.
- **Consequences:** the visual project always has one test more than there are examples.

### The app shell frames app pages and error pages, not test-only pages (2026-12-02)

- **Question:** which pages does the app shell wrap? The gallery has its own `<main>` and a `Navbar` example whose "Main" navigation would appear twice inside the shell.
- **Decision:** the root layout keeps only what every page needs (the locale, toasts, confirmations). App pages live in the route group `src/routes/(app)/`, whose layout renders the frame (`AppFrame`: the app shell with the brand, the main navigation and the footer). The root `+error.svelte` renders the same frame itself, so every error page, a 404 on an unknown address included, has it. The test-only pages under `(test)` stay bare; one that needs the frame renders `AppFrame` itself.
- **Consequences:** a new app page goes under `(app)`. The gallery and its screenshots are unchanged.

### Placeholder navigation: only the start page (2026-12-02)

- **Question:** which items does the main navigation have before the real sections exist?
- **Decision:** a single "Home" link to `/`. The list lives in `src/lib/components/nav.ts`; later tasks append their sections, and plugins add items through the `nav.main` slot once it exists. No link leads to a page that does not exist yet.
- **Consequences:** the start page is the only current item for now.

### The footer: version, language picker and theme toggle (2026-12-02)

- **Question:** what does the footer show, and where do the language picker and the theme toggle go?
- **Decision:** the footer shows "Tingbok <version>" (plain text, from `APP_VERSION` or the package version, like `/healthz`) beside the language picker and the theme toggle.
- **Consequences:** both controls stay "at the bottom of every page", as the earlier changelog entries say.

### Page titles come from load data (2026-12-02)

- **Question:** how does a page set its `<title>` ("<page title> · <site name>")?
- **Decision:** a page returns `title` from its universal load as a message reference (`{ title: m.home_title }`); the app layout resolves it and renders `<title>`. A page without a title gets the site name alone. Error pages use their heading. The site name is the constant "Tingbok" (`src/lib/site.ts`) until the search-engine and sharing settings make it an instance setting, and the `SeoHead` component takes over the head then.
- **Consequences:** a message reference, not a string, so it resolves in the page's language on the server and in the browser.

### `NoScriptNotice` in the SDK (2026-12-02)

- **Question:** where does the notice for pages that need JavaScript live?
- **Decision:** in the plugin SDK (`@tingbok/plugin-sdk/ui`), so plugin pages that need JavaScript use the same notice. It renders in `<noscript>` and takes an optional `href` to the read-only view.
- **Consequences:** a new part of the SDK's public API. Playwright's text locators skip `<noscript>` content, so the e2e test finds the notice with CSS and role locators.

### A static bilingual fallback error page (2026-12-02)

- **Question:** SvelteKit sends the static `src/error.html` when even the error page cannot render. It cannot use messages. Keep SvelteKit's built-in English page, or write one?
- **Decision:** a minimal `src/error.html` that says the same in English and German, with the status and a link to the start page. It needs no JavaScript and follows the system's light or dark setting.
- **Consequences:** its two texts are maintained by hand, outside the message catalogues.

### The start page shows only its heading (2026-12-02)

- **Question:** what does the start page show until the dashboard exists?
- **Decision:** only the heading "Home" / "Startseite". No tag line; `/` becomes the dashboard later.
- **Consequences:** none.

### Browser tests run before the other layers (2026-12-02)

- **Question:** component tests sometimes failed to import ("Failed to fetch dynamically imported module"), mostly with a cold Vite cache. The cause: starting a Docker container adds a network interface, and Chromium then cancels every request in flight (`ERR_NETWORK_CHANGED`). `config.integration.test.ts` starts its own TLS PostgreSQL while the browser loads the first test modules (also in CI, where `DB_NAME` is set). Fix it by ordering the layers, or by moving that container into the global setup?
- **Decision:** order the layers. In `vitest.config.ts` the component layer has `sequence.groupOrder` 0 and every other layer 1, so the browser tests finish before any test file can start a container. Global setups still run before all tests.
- **Consequences:** a full run takes about as long as the component layer longer. Tests may keep starting their own containers (later fixtures such as Radicale or Keycloak), as long as they are not component tests. These fixes were done as a follow-up to P1-9 (branch `p1-9-test-flakes`).

### E2E tests wait for hydration (2026-12-02)

- **Question:** some e2e tests clicked right after `goto`, before SvelteKit had hydrated the page, so the click was a plain form post or did nothing (`confirm.test.ts` failed about one run in ten). SvelteKit has no public hydration signal. A marker for all pages, or per-page signals?
- **Decision:** a marker. The root layout sets `data-hydrated` on `<html>` on mount (after every child component has mounted), and the e2e `test` has a `gotoHydrated(url)` fixture that opens a page and waits for it. Tests use it before clicks or keys that need JavaScript.
- **Consequences:** the attribute is also set in production, where it does nothing.

## Phase 2

### The pino logger before the rest of P2-10 (2026-12-02)

- **Question:** a minimal hand-written logger already existed. Should pino come before the rest of P2-10, and if so how?
- **Decision:** yes. The logger part of P2-10 is done first, on its own branch and with P2-10 commits:
  - Server logging goes through pino: JSON lines on stdout, error and fatal on stderr, the level as a label and the time as an ISO instant. Under the Vite dev server, pino-pretty prints readable lines. Builds never contain pino-pretty.
  - A new `LOG_LEVEL` variable sets the level: `info` by default, and `debug` in `.env.development`.
  - An invalid configuration is reported through the logger as one `fatal` entry that lists the problems. It is no longer plain text.
  - Command output (`config:check`, the release and i18n scripts), the Vite dev plugins and the mock OIDC provider's CLI keep printing to the console.
  - The plugin SDK does not depend on pino. It exports a `Logger` type (`@tingbok/plugin-sdk/log`), a subset of pino's API that pino's logger satisfies, so the host passes a pino child logger as `ctx.logger`.
- **Consequences:** P2-10 still owes request and instance IDs, redaction, `/readyz` and `/metrics`. pino and pino-pretty are `devDependencies` because pino is bundled.

### Every instance migrates at startup (2026-12-02)

- **Question:** should migrations run in a separate `migrate` step before the instances start, with `MIGRATE_ON_START=1` as an opt-in for single-instance setups, or in every instance at startup?
- **Decision:** every instance applies pending migrations at startup under an advisory lock: instances take turns, and once one has migrated the others find nothing to do. There is no `MIGRATE_ON_START` switch. `node build/migrate.js` stays for operators who want to migrate before a rollout. An instance that cannot migrate logs why and exits with code 1. See ADR 0022.
- **Consequences:** every instance needs credentials that may migrate. The image ships `drizzle/`. The `migrate` service is removed from `docker-compose.replicas.yml`. Everything that starts the server needs a database, including the e2e tests.

### A separate, optional migrator login (2026-12-02)

- **Question:** the app and migrator roles need credentials, but the configuration had one `DB_USER`/`DB_PASSWORD`. How do the two roles log in?
- **Decision:** optional `DB_MIGRATE_USER` and `DB_MIGRATE_PASSWORD` (a secret, in all three secret forms). When set, the instance migrates as that login, which owns the schema, and then grants `DB_USER` exactly its privileges on the core tables: read and write by default, narrower where the code's privilege map says so (`schema_version`: `SELECT` only). The grants are revoked and re-applied on every run. When unset, `DB_USER` migrates. Setting only one of the two is a configuration error. See ADR 0022.
- **Consequences:** the pool that serves requests has no DDL rights when the separate login is used. The audit log will add its narrower grants to the privilege map. Integration tests that create roles need a test-server user with `CREATEROLE`.

### Schema version and compatibility range (2026-12-02)

- **Question:** what is the schema version, what range does code support, and how is the record written so it can never disagree with the applied migrations?
- **Decision:** the schema version is the number of migrations in Drizzle's migrations table, written in the same transaction as the migrations. The code version is the number of migrations the code ships. The one-row table `schema_version` holds `compatible_from`, which a contract migration raises with its own SQL statement. Code is in range when `compatible_from ≤ code ≤ schema version`. See ADR 0022.
- **Consequences:** a contract migration is a hand-written migration that sets `compatible_from`. Released migrations are never removed or squashed.

### `/readyz` arrives with the database (2026-12-02)

- **Question:** `/readyz` belongs to observability (P2-10), but the database task must show that an instance outside the supported schema range reports not ready.
- **Decision:** the database task adds `GET /readyz` with two checks, `database` and `schema` (version, `compatible_from`, the code's version, and a reason when out of range). It answers 200 when both pass and 503 otherwise, without host names or secrets.
- **Consequences:** P2-10 adds the bus and the jobs to the same route. The e2e web server waits for `/readyz`.

### UUIDv7 from the database, plus a small in-repo generator (2026-12-02)

- **Question:** how are UUIDv7 primary keys generated?
- **Decision:** the column helper `id()` declares a `uuid` primary key with default `uuidv7()` (native since PostgreSQL 18). An in-repo `uuidv7()` (RFC 9562, injectable clock and randomness) covers IDs needed before an insert. No package is added.
- **Consequences:** listed in `docs/dependencies.md` as an in-repo replacement.

### `instance_setting`: key, value, version, updated_at (2026-12-02)

- **Question:** what shape does `instance_setting` have?
- **Decision:** `key text primary key, value jsonb not null, version integer not null default 1, updated_at timestamptz not null default now()`, with typed helpers that validate with a Valibot schema per key. Every write raises `version`; a write may require an expected version (compare-and-set; 0 means "nothing stored yet"). Who changed a setting goes into the audit log, not the row.
- **Consequences:** settings screens can detect concurrent edits instead of silently overwriting them.

### `DB_POOL_MAX` (2026-12-02)

- **Question:** should the core pool size be configurable?
- **Decision:** yes: `DB_POOL_MAX`, a whole number from 1 to 100, default 10.
- **Consequences:** documented in `.env.example` and the README with the connection budget (instances × pool size).

### Seeds: a development command, never in the image (2026-12-02)

- **Question:** what does the seed framework consist of?
- **Decision:** seeds are named, idempotent functions in an append-only registry. `npm run seed [-- --seed <n>]` migrates the database and runs all seeds in one transaction under an advisory lock. Each seed gets a clock and reproducible randomness (its own stream per name, so adding a seed does not change the others). The command is bundled into `.dev/seed/` with `.env.development` loaded, never into `build/` or the image; the image check looks for its marker. It refuses `NODE_ENV=production`.
- **Consequences:** demo data arrives with the features it shows. The README screenshots will use `--seed` to reproduce data.

### The e2e server gets a database of its own (2026-12-02)

- **Question:** the e2e tests ran without a database. Now that every start migrates, how do they get one?
- **Decision:** Playwright starts `tests/e2e/server.ts`. With `DB_NAME` set, it creates a scratch database on that server; otherwise it starts a Testcontainers `postgres:19`. Then it starts `build/server.js` and removes the database when stopped. CI's `test:e2e` job has a `postgres:19` service container.
- **Consequences:** local e2e and visual runs need Docker, or a server named by `DB_*` whose user may create databases.

### Drizzle v1's migration layout counts as generated (2026-12-02)

- **Question:** drizzle-kit 1.0 writes `drizzle/<timestamp>_<name>/migration.sql` and `snapshot.json` instead of `drizzle/meta/`. Which files are generated?
- **Decision:** `drizzle/*/snapshot.json` replaces `drizzle/meta/` in `.prettierignore`, the generated-files guard and the code-style rule. `migration.sql` stays editable only for hand-written (custom) migrations; Prettier never formats SQL.
- **Consequences:** none beyond the lists; drizzle-kit is a `devDependency` pinned to `1.0.0-rc.6` like `drizzle-orm`.

### The `auth.login` hook is a typed seam until the hooks engine exists (2026-12-03)

- **Question:** every successful sign-in must emit the `auth.login` hook, but the hooks engine and the outbox, through which after-hooks are delivered, come later. Build the outbox first, leave the hook out, or add a seam?
- **Decision:** a typed seam. Authentication calls one emit function with a typed payload exactly once per successful sign-in, when the session is created. Until the hooks engine exists it only logs. The hooks engine connects it to the hook system and the outbox.
- **Consequences:** the tests already check that it fires exactly once per sign-in. No reordering of the plan.

### A minimal two-instance harness comes with authentication (2026-12-03)

- **Question:** authentication must show that a session made on one instance is valid on another and that the sign-in rate limit counts across both. The multi-instance harness is a later task.
- **Decision:** authentication adds a small helper in `tests/multi-instance/` that starts two processes of the built server on one scratch database (no proxy, no kill or restart), plus those two tests. The harness task extends it with the proxy and the kill and restart helpers.
- **Consequences:** the `test:multi-instance` job runs real tests from now on.

### `requireUser()` before the remote-function infrastructure (2026-12-03)

- **Question:** an unauthenticated call to a protected remote function must be rejected, but the remote-function wrappers come later.
- **Decision:** a small `requireUser()` in `src/lib/server/auth/` answers 401 without a session. A test-only remote query uses it. The remote-function infrastructure folds the helper into its wrappers.
- **Consequences:** none for users; the check is proven before the wrappers exist.

### The authentication secret is derived from `SETTINGS_ENCRYPTION_KEY` (2026-12-03)

- **Question:** better-auth needs a secret to sign its cookies and to encrypt the stored OAuth tokens. Add a new secret variable, or derive it?
- **Decision:** derived from `SETTINGS_ENCRYPTION_KEY` with HKDF, as other keys are. There is no new variable.
- **Consequences:** changing `SETTINGS_ENCRYPTION_KEY` signs everyone out and makes the stored refresh tokens unreadable, so users must sign in again.

### The client address comes from adapter-node (2026-12-03)

- **Question:** better-auth's sign-in rate limit counts per client IP, which it reads from a request header. Without one, all visitors share one counter. How does the app find the client's address?
- **Decision:** SvelteKit's adapter-node works it out (the socket address by default; behind a proxy as configured with its `ADDRESS_HEADER` and `XFF_DEPTH` variables), and `event.getClientAddress()` returns it. Before better-auth sees a request, the app replaces its `X-Forwarded-For` header with that single address, and better-auth trusts it.
- **Consequences:** a client cannot choose its own address by sending the header. Operators behind a reverse proxy set `ADDRESS_HEADER` (and `XFF_DEPTH`), as adapter-node documents; the multi-instance compose file does so for Caddy.

### OIDC settings and `Secure` cookies (2026-12-03)

- **Question:** which OIDC settings does authentication add now, and when are its cookies `Secure` (the design says "in production")?
- **Decision:** `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (a secret) are required; `OIDC_SCOPES` defaults to `openid profile email offline_access`. The groups settings and the required `OIDC_ADMIN_GROUP` come with the groups task. Cookies are `Secure` whenever `PUBLIC_URL` is `https`, like the language cookie.
- **Consequences:** an instance without OIDC settings does not start. A local setup over plain `http` keeps working.

### The compose files take the OIDC settings from the environment (2026-12-03)

- **Question:** the compose files must now give the app its OIDC settings. With the `mock-oidc` profile, the browser and the app container need one issuer address that both can reach: `localhost:4010` fails inside the container, and `mock-oidc:4010` fails in the browser.
- **Decision:** the compose files require `OIDC_ISSUER` and `OIDC_CLIENT_ID` from the shell or `.env`, and read the client secret as the Docker secret `oidc_client_secret`. Their header comments explain how to use the mock provider: an address both sides reach, such as the host's LAN address, set as both `OIDC_ISSUER` and `MOCK_OIDC_ISSUER`.
- **Consequences:** no compose file points at the mock by default. Trying Tingbok from zero with the mock needs one extra variable.

### Sign-in page, navbar and sign-out (2026-12-03)

- **Questions:** how do signing in and out look, and what does signing out end?
- **Decisions:**
  - A `/login` page with a heading, one "Sign in" button (a form post) and a message after a failed or rate-limited sign-in. The navbar's user area shows a "Sign in" link to it when nobody is signed in, and the user's name with a "Sign out" button (a form post) otherwise. After signing in, the user returns to the page they came from (`redirect`, same-site paths only). No page requires sign-in yet.
  - Signing out ends the app's session only, then shows the start page. The provider's session stays, so signing in again may not ask for a password.
- **Consequences:** both work without JavaScript. The user documentation explains that signing out does not sign out of the identity provider.

### better-auth serves only an allowlist of endpoints over HTTP (2026-12-03)

- **Question:** better-auth serves about 30 endpoints under `/api/auth/` (session lists, account linking, token access, user updates and more), and the app uses only a few of them. Should the unused ones be closed, and how?
- **Decision:** an allowlist in code. `HTTP_ENDPOINTS` in `src/lib/server/auth/auth.ts` names the endpoints served over HTTP; today that is only the provider's callback (`/callback/:id`). The app's request handler (`handleAuth`) passes only those paths to better-auth. Every other path under `/api/auth/` goes to the app, which answers with its 404 page. The app keeps calling what it needs on the server: the session through `auth().api`, and the start of a sign-in through `auth().handler` with a request it builds (`/auth/sign-in`). `disabledPaths` still closes the credential endpoints as a second line. better-auth's own error page is replaced by the sign-in page (`onAPIError.errorURL`), which shows that signing in failed.
- **Why in the handler, not in a better-auth plugin:** better-auth counts a request in its database rate limiter before a plugin's `onRequest` runs, so closed paths would still cost a database write each.
- **Consequences:** endpoints that a later better-auth version adds stay closed until someone lists them. To serve one again, add its path to `HTTP_ENDPOINTS` with a test and record why here.

### Every secret can be given as a variable, a file or a mounted secret (2026-12-03)

- **Question:** should every secret the app reads from the environment also be accepted as `NAME_FILE` and as a mounted Docker or Kubernetes secret?
- **Decision:** yes, always. A rule in `.claude/rules/code-style.md` and the tooling test `tests/tooling/secrets.test.ts` enforce it. The test checks that a variable whose name says it holds a secret is in `SECRET_NAMES`, that each secret has a `_FILE` form (and only secrets have one), and that `.env.example` and the README document it as a secret. At the time of this decision all five secrets (`DB_PASSWORD`, `DB_MIGRATE_PASSWORD`, `DB_SSL_CA`, `SETTINGS_ENCRYPTION_KEY`, `OIDC_CLIENT_SECRET`) already met it.
- **Consequences:** a new secret that misses either form, or its documentation, fails the tooling tests.

### The app performs the forced group refresh itself (2026-12-03)

- **Question:** better-auth's `refreshToken` endpoint reports every failure as `FAILED_TO_REFRESH_ACCESS_TOKEN`, so the app cannot tell a revoked user (`invalid_grant`: end the session) from an unreachable provider (keep the last groups until `GROUPS_MAX_AGE_SECONDS`). Refresh through better-auth anyway and end the session on any failure, probe the provider after a failure, or refresh in the app?
- **Decision:** the app refreshes itself with better-auth's public `better-auth/oauth2` exports (`refreshAccessToken`, `decryptOAuthToken`, `setTokenUtil`): the same token request with the same client authentication, the new tokens stored encrypted in `account`, and the token and group writes in one transaction while a per-account advisory lock is held (outside any transaction, so no provider call runs inside one). See ADR 0023. (The lock was replaced by a lease, and the request is built with `refreshAccessTokenRequest`; see below.)
- **Consequences:** a deviation from "better-auth's `refreshToken`" in the design. An outage keeps users signed in until the hard maximum; a revocation ends the session at the next check.

### Group and user events are typed seams until the outbox exists (2026-12-03)

- **Question:** `group.changed`, `user.created`, `user.updated` and `user.deleted` go through the outbox, which comes later (with the jobs and the hooks engine). Build the outbox first, or emit through seams?
- **Decision:** typed seams, as for `auth.login`: one emit function per event with its payload, called with the transaction that makes the change, logging only for now. The outbox task turns them into `emit(tx, event)`.
- **Consequences:** the tests already check that each event is emitted exactly once per change. No reordering of the plan.

### Name, email and username follow the provider (2026-12-03)

- **Question:** `user.updated` lists the changed `name`, `email`, `locale` or `username` claims at sign-in, but the user table had no username, kept name and email from the first sign-in, and its `locale` is the user's own setting.
- **Decision:** at every sign-in, `name` and `email` are taken from the provider and a new nullable column `user.username` holds `preferred_username`. `user.updated` lists those that changed. A sign-in never touches the language setting, so `locale` never appears at sign-in; changing the language setting may emit `user.updated` with `locale` later.
- **Consequences:** a changed email that another user already has is kept unchanged and logged.

### `user.deleted` is a seam without a caller (2026-12-03)

- **Question:** nothing deletes users in version 1. What should the groups task do about `user.deleted`?
- **Decision:** define the payload (`{ userId }`) and the emit function, with a test. Whatever deletes users later calls it in its transaction.
- **Consequences:** none for users.

### The "no groups received" page is shown once after signing in (2026-12-03)

- **Question:** a missing or malformed groups claim means no groups and an explanatory page. Show it on every app page while the claim is missing, or once after signing in?
- **Decision:** once: a sign-in whose claim was missing or malformed ends on `/no-groups`, which explains it and links on to the page the user came from. The user is then signed in without groups. Nothing about the missing claim is stored; it is logged.
- **Consequences:** a refresh that loses the claim removes the groups without showing the page.

### Ending a session after a failed refresh (2026-12-03)

- **Question:** what is ended when the provider rejects the refresh, or the groups pass `GROUPS_MAX_AGE_SECONDS` during an outage, and what does the user see?
- **Decision:** every session of the user is deleted (they share one refresh token), and the cookie is cleared. A page request is redirected to the sign-in page with the message that the session has ended, returning to the page afterwards. Other requests continue signed out, so a protected remote function answers 401.
- **Consequences:** the user's other browsers see the same at their next request.

### Server requests go through `#lib/server/http/fetch.ts` from now on (2026-12-03)

- **Question:** reading the groups from userinfo (and the provider's discovery document and keys) needs server-side requests, but the request wrapper that the lint rule points to did not exist yet.
- **Decision:** the wrapper is created now as the one place for server requests: a timeout, no redirects, a user agent. The private-address guard joins it with webhooks or the security pass; the identity provider is an admin-configured endpoint and stays exempt from it.
- **Consequences:** none for users.

### The Keycloak check runs nightly (2026-12-03)

- **Question:** how often does the scheduled `test:idp-keycloak` job, which repeats the refresh flow against a real Keycloak, run, and where?
- **Decision:** a separate workflow, `.github/workflows/idp-keycloak.yml`, nightly and on demand (`workflow_dispatch`). It is not a required check.
- **Consequences:** a Keycloak or better-auth change that breaks the refresh shows up within a day, without slowing down pull requests.

### The refresh is claimed with a lease, not an advisory lock (2026-12-03)

- **Question:** review found that the advisory lock held on a reserved pool connection, with the refresh's queries on further connections, can deadlock an instance once as many users refresh at once as the pool has connections, and that during an outage the waiting requests of one user call the provider again one after another. Use a lease column, a non-blocking try-lock on one connection, or keep the lock and run everything on its connection?
- **Decision:** a lease. `user_group_sync` gets `refreshing_until` (claimed by compare-and-set, ending on its own) and `retry_after` (a pause after a failed attempt: the refresh interval, at most 60 seconds); `refreshed_at` becomes nullable (never synced). No connection is held during the provider call, and requests that lose the claim serve the stored snapshot. The token request is built with better-auth's `refreshAccessTokenRequest` and sent through `#lib/server/http/fetch.ts`, so the timeout cancels it. ADR 0023 is revised accordingly.
- **Consequences:** while a refresh is in flight, other requests of that user see the previous groups for at most the lease (about 15 seconds). A provider that is down is asked at most once per pause per user.

### Name, email and username also follow the provider at a refresh (2026-12-03)

- **Question:** the profile was brought in line at every sign-in only. Also at every group refresh?
- **Decision:** yes. A refresh reads the profile from the new, verified ID token and updates name, email and username in the snapshot's transaction, emitting `user.updated` with the changed fields. Without a new ID token the profile stays as it is.
- **Consequences:** a renamed user shows the new name within the refresh interval.

### An ended session says why it ended (2026-12-03)

- **Question:** the sign-in page said that the provider "no longer confirms your account" also when the groups had expired during an outage. One neutral message, or a separate one?
- **Decision:** a separate problem code, `session-expired`, with its own message in English and German: the organisation's sign-in could not be reached for a while. `session-ended` stays for a rejection by the provider.
- **Consequences:** users of an outage are not sent to their admin about an account problem that does not exist.

### Groups are kept fresh by a background refresh; the maximum age is 24 hours (2026-12-03)

- **Question:** groups were refreshed only on a user's requests, and the hard maximum (`GROUPS_MAX_AGE_SECONDS`, 3600) counted from the last successful refresh. A short provider outage therefore logged out every user who had been idle for more than an hour. Measuring the outage's length instead would keep days-old groups in use, which is not wanted.
- **Decision:** three parts. (1) `GROUPS_MAX_AGE_SECONDS` defaults to 86400 (24 hours): without a successful refresh for that long, the next failed refresh ends the sessions when the user becomes active. (2) A background job refreshes the groups of every user with an unexpired session, active or not, every `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS` (default 14400, 4 hours); it is the new task P2-16 right after the job queue (P2-8). (3) The refresh on requests stays at `GROUPS_REFRESH_INTERVAL_SECONDS` (300); its failures never end a session before the maximum age. A rejection (`invalid_grant`) still ends the sessions at once, from either refresh.
- **Consequences:** once P2-16 is done, a provider outage shorter than about 20 hours logs nobody out. Until then, the new default already spares users idle for less than 24 hours. During an outage, groups can be up to 24 hours old.

### The groups snapshot is in `event.locals` (2026-12-03)

- **Question:** a removed admin must lose admin at the next refresh, but the policy with `isAdmin` comes with the permissions task.
- **Decision:** the request handle puts the current, refreshed snapshot into `event.locals.user.groups`; it is never copied into the session. The tests check that the admin group is gone after the refresh. The permission policy reads it from there.
- **Consequences:** none for users.

### The access lists get a minimal meeting type table now (2026-12-03)

- **Question:** the policy reads the types' access lists from `meeting_type_access`, but the `meeting_type` table was planned with the protocol tables later in the plan. Create a minimal type table now, create only the access table without a foreign key, or keep the lists behind an interface until then?
- **Decision:** create `meeting_type` now with only `id` and `anonymous_read`, and `meeting_type_access (type_id → meeting_type, level, group_name)` with its foreign key, primary key over all three columns and a check on the level. The protocol tables task adds the remaining columns as an expand migration.
- **Consequences:** the access-list cache and its tests use real data from the start. Nothing writes the lists before the meeting type admin exists.

### The access-list cache is invalidated by hand until the bus exists (2026-12-03)

- **Question:** the per-instance cache of the access lists must be invalidated through the bus, which comes later. Build the bus first, cache without the bus, or load the lists on every request?
- **Decision:** a per-instance cache with an explicit `invalidateTypeAccess()` and a 30-second time to live as a safety net. The bus task wires `invalidate()` to its messages.
- **Consequences:** none for users: nothing writes the lists yet. Until the bus is wired, a change made on one instance would reach the others within 30 seconds.

### Anonymous list queries get their own filter kind (2026-12-03)

- **Question:** anonymous visitors may read only published protocols of types with `anonymous_read`, but a `TypeFilter` held only type ids, so `filter()` could not say "published". Add a new filter kind, a flag on the `types` kind, or leave the published condition to the callers?
- **Decision:** a new kind, `{ kind: 'published'; typeIds }`. The Drizzle helper (`filterCondition`) needs a "published" condition for it and admits no rows without one. Anonymous visitors' `accessLevel` is `public` on a published protocol of such a type, otherwise `none`.
- **Consequences:** a list query that switches over the filter kinds fails to compile until it handles the new kind, instead of showing drafts.

### The system actor passes every check (2026-12-03)

- **Question:** what may the `system` actor (jobs, the indexer) do?
- **Decision:** everything: `can` is true for every known permission, `filter` is `all` and `accessLevel` is `manage`. An unknown permission, a type-scoped permission without a resource and an unknown type are still denied, and the `permission.check` hook can still deny.
- **Consequences:** jobs act without groups. Restricting them later would be a policy change.

### A token's level is capped by its scopes (2026-12-03)

- **Question:** a token acts with its owner's live groups, limited to its scopes. What does `accessLevel` report for it?
- **Decision:** the owner's level, capped by the scopes: `manage` if the token holds `core:meeting-type.manage` on the type, `editorial` for `core:protocol.edit`, `internal` for `core:protocol.read-internal`, `public` for `core:protocol.read`, otherwise `none`.
- **Consequences:** code that reads the level instead of calling `can` still respects a token's scopes.

### Permissions carry their labels from the start (2026-12-03)

- **Question:** the specification gives `registerPermission` a `label` for the permissions overview, which the plan's permissions task left out. Add the labels with the registry or with the overview?
- **Decision:** with the registry. `label` is a required message reference, and core's permissions have English and German labels.
- **Consequences:** the permissions overview only needs to show them.

### The remote-function example is a real session page (2026-12-03)

- **Question:** the remote-function infrastructure needs an example `session.remote.ts` with a form that has client preflight, server revalidation and a permission denial with a typed error, but nothing said what it does.
- **Decision:** a real feature. `session.remote.ts` has a query listing the signed-in user's active sessions and a form `endOtherSessions` that signs the user out everywhere else and keeps the current session. The form has no fields (an empty schema; preflight and revalidation still run) and is confirmed with a `ConfirmDialog`. A new page `/account/sessions`, linked from the header's user area, shows every active session with its browser, IP address, start and expiry, the current one marked; there is no "last active", because only the start and the expiry are stored reliably. The browser is a short "browser on system" summary from a small in-repo user-agent parser, falling back to the raw text. Both functions check a new global permission `core:session.manage` (every signed-in user).
- **Consequences:** user-visible, with a changeset. Ending other sessions is security-relevant: until the audit log exists it emits a typed seam event that only logs, and the audit log task turns it into an audit entry.

### Typed errors are thrown HTTP errors with a code (2026-12-03)

- **Question:** should a typed error (permission denied, not found, …) be thrown or returned as a result value?
- **Decision:** thrown, as a SvelteKit HTTP error whose body is `App.Error = { message, code }`: `code` is a typed union, `message` is localised on the server in the request's locale. `requirePermission()` uses it for its 401 and 403.
- **Consequences:** callers need no result unions; without JavaScript a denied form shows the error page.

### A rule that allows everyone (2026-12-03)

- **Question:** the language picker's permission check needs a rule that allows everyone, anonymous visitors included, which the rule kinds did not offer.
- **Decision:** a new rule kind `{ anyone: true }`, for global permissions only, and the permission `core:locale.choose` with it. Anonymous visitors hold a permission whose own rule is `anyone`; tokens still need it in their scopes.
- **Consequences:** plugins can declare such permissions too, and they appear in the permissions overview.

### A remote function may skip the permission check when it says why (2026-12-03)

- **Question:** every remote function had to check a permission. Should a function that anyone may call be allowed to state why it needs no check instead?
- **Decision:** yes. The wrappers take either `{ permission, resource? }` or `{ noPermission: "<reason>" }`; the reason must not be empty and is kept in the function's definition. The rule, the skill, `CONTRIBUTE.md` and the specification say: check a permission, or give the reason. The language picker keeps its permission `core:locale.choose`.
- **Consequences:** such a function runs for anyone, anonymous visitors included, and the `permission.check` hook cannot deny it, nor does it show in the permissions overview; reviewers check that the reason holds. A permission is still preferred wherever one fits.

### Remote functions are tested by running their definition (2026-12-03)

- **Question:** SvelteKit has no public helper that calls remote functions in tests.
- **Decision:** the wrappers remember each remote function's schema, permission and handler. `tests/helpers/remote.ts` runs that definition as SvelteKit would (validation, permission, transaction, typed errors) with given request data and a test database. One e2e test covers the real HTTP round trip.
- **Consequences:** remote functions are covered by fast integration tests without a running app.

### Q8: audit log retention (2026-12-03)

- **Question:** how long are audit entries kept: indefinitely with a purge by an admin, a fixed period with automatic deletion, or a configurable period, off by default?
- **Decision:** a configurable retention, off by default. `AUDIT_RETENTION_DAYS` (unset by default) is the age the purge uses. The purge command `node build/audit-purge.js [--older-than-days N]` exists from the audit log task on; the daily job that purges automatically comes with the job queue (P2-8). Until then, the variable only sets the command's default. Without the variable and without `--older-than-days`, nothing is deleted. Every purge writes its own audit entry. See ADR 0024.
- **Consequences:** a changeset and the README describe the variable and the command. The jobs task adds the job.

### Only the audit purge login may delete audit entries (2026-12-03)

- **Question:** the purge must run under its own role and the app login must not be able to change or delete entries, but without a separate migrator login the app login owns every table. How does the purge log in, and what protects the log in a single-login setup?
- **Decision:** an optional purge login, `DB_AUDIT_PURGE_USER` and `DB_AUDIT_PURGE_PASSWORD` (a secret, in all three forms; both or neither). Unset, the migrating login purges (`DB_MIGRATE_USER`, else `DB_USER`); the automatic purge in the instances uses the same fallback. Every migration run records the purge login in `audit_purge_login` and grants it what the purge needs. A trigger rejects every `UPDATE` and `TRUNCATE` on `audit_log` and every `DELETE` except by that login, so not even an owning login can change entries through ordinary SQL. See ADR 0024.
- **Consequences:** with separate migrator and purge logins, the app login can only add and read entries. With one login for everything, that login may purge.

### Verification after a purge starts at a recorded anchor (2026-12-03)

- **Question:** a purge removes the start of the hash chain. How does `verify()` still detect entries removed from the start?
- **Decision:** the purge writes a `core:audit.purged` entry with the cutoff, the count and the anchor (the `prev_hash` the remaining chain starts with). `verify()` checks that the oldest remaining entry starts at the anchor of the newest purge entry, or at the genesis hash when nothing was purged. The purge never removes the newest entry, so its own entry links to the remaining chain.
- **Consequences:** removing entries from the start without a purge is detected; removing the newest entries is not.

### Sign-ins are recorded by a database trigger; the database keeps the chain (2026-12-03)

- **Question:** better-auth creates the session itself and runs its after-hook only after that write has committed, so app code cannot write the sign-in entry in the session's transaction. How is the sign-in entry written?
- **Decision:** a trigger on `INSERT` into `session` writes `core:auth.login` in the same transaction. So that the hash has one implementation, every audit entry gets its `seq`, `prev_hash` and `hash` from a `BEFORE INSERT` trigger on `audit_log` (advisory lock, previous hash, the SQL function `audit_row_hash()`); `verify()` recomputes with the same function. See ADR 0024.
- **Consequences:** no writer can append a wrongly linked entry. Appends must run in `READ COMMITTED` transactions.

### `audit_log.seq` fixes the chain order (2026-12-03)

- **Question:** neither the UUIDv7 id nor the time is guaranteed to follow the order in which appends take the lock. May the table get a column for the order?
- **Decision:** yes: `seq bigint`, unique, assigned from the sequence `audit_log_seq` while the append lock is held. Verification and the purge walk the chain by `seq`.
- **Consequences:** the specification's column list gains `seq`; the audit log also accepts the actor kind `anonymous`, for failed sign-ins.

### What counts as a failed sign-in (2026-12-03)

- **Question:** sign-in is through the provider only. Which events are audited as failed sign-ins?
- **Decision:** every answer of the provider callback that ends without a session: an error from the provider (such as `access_denied`), an invalid state, a failed token or ID-token check, and a callback refused by the sign-in rate limit. The entry has the anonymous actor, the address, the browser and the reason code; never a token or code. A sign-in whose groups claim was missing creates a session and is not a failure.
- **Consequences:** the entry is written on its own transaction (there is no change to record it with); a failure to write it is logged and does not change the answer.

### Access-list changes: a helper now, the call with the meeting type admin (2026-12-03)

- **Question:** access-list changes must be audited, but nothing writes the access lists yet. What does the audit log task deliver for them?
- **Decision:** a tested helper, `auditAccessListsChanged()` in `#lib/server/audit/core.ts`, which records the four lists before and after (group names, sorted). The meeting type admin (P6-3) calls it in the transaction that replaces the lists. No write path is added now.
- **Consequences:** the meeting type admin task must call the helper; `docs/progress.md` notes it.

### Where a permission is used: a declared list, checked by a test (2026-12-05)

- **Question:** the permissions overview shows where each permission is used. How is that known?
- **Decision:** each permission's definition lists its uses (`uses`: repository paths of the routes and remote functions that check it). A unit test fails when a source file names a core permission that its list does not include, or when a listed file does not exist or does not name the permission.
- **Consequences:** `PermissionDef` gains the optional field `uses`. Plugins declare theirs the same way. No build step; the overview shows the declared paths.

### The known groups: the snapshot table, the admin group and the access lists (2026-12-05)

- **Question:** which groups does the permissions overview list as known?
- **Decision:** the union of the groups in the SSO snapshot table (with the time last seen), the admin group and every group named in a meeting type access list. Each group shows where it is used: the admin group, or the type and level of each access list that names it.
- **Consequences:** a group no user has in the snapshot still appears when an access list names it.

### The permissions overview is gated by `core:permission.read` (2026-12-05)

- **Question:** which permission gates the permissions overview page?
- **Decision:** a new core permission, `core:permission.read` (global, rule `admin`), with a row in the v1 permission matrix and its own label.
- **Consequences:** the matrix gains one row. Admins hold the permission through the admin group, as before.

### The audit viewer's access-list rows come from a test-only seed until P6-3 (2026-12-05)

- **Question:** the audit viewer must show access-list changes, but nothing writes access lists until P6-3. How is that acceptance met?
- **Decision:** an end-to-end test uses a test-only command that writes an access-list change through `auditAccessListsChanged()` in one transaction, and the viewer shows it. The real write path arrives with the meeting type admin (P6-3), which calls the same helper.
- **Consequences:** the test-only command exists only in e2e builds (the `tingbok-test-route` marker). Component and integration tests cover the viewer's rendering of access-list entries.

### Plugin permissions in the overview: a fixture in e2e builds (2026-12-05)

- **Question:** the overview acceptance requires plugin permissions and their implications, but the plugin runtime arrives in Phase 3. How is it met?
- **Decision:** e2e builds register a fixture plugin's permissions, with an implication of a core permission and an implication of its own, into the registry. Production builds do not contain them.
- **Consequences:** the fixture is test-only code behind `__TEST_ROUTES__`. Its labels are messages that the overview's own e2e test uses. The plugin runtime (P3) replaces the fixture with real plugins.

### The CSV export of the audit log is not audited (2026-12-05)

- **Question:** should exporting the audit log as CSV itself be recorded in the audit log?
- **Decision:** no. The export is a read; `core:audit.exported` is not added, and SPEC §10.6 keeps its list of audited events.
- **Consequences:** an export leaves no entry. It is still gated by `core:audit.read`.

### UI polish: outside clicks, pickers, theme toggle, spacing and width (2026-12-05)

- **Question:** the owner asked for several changes to the component behaviour and the styling after Phase 1 (task P1-11). Some of them change earlier decisions: the compact density of SPEC §11 and the no-JavaScript form of the pickers (P1-7).
- **Decision:**
  - The small-screen menu of the app shell closes on a click outside it. `Modal` and `Drawer` close on a click on their backdrop, like Escape. The inline `Details` disclosure keeps its behaviour, and `Dropdown` already closed on an outside click (`popover="auto"`).
  - Without JavaScript, `DatePicker` and `TimePicker` render the browser's native `<input type="date">` and `<input type="time">`. With JavaScript, those stay in the page hidden, are kept in sync with the enhanced field, and are the inputs that send the value under `name`. Which of the two shows is decided by CSS (`scripting` media feature), so there is no flash before hydration.
  - The date picker's calendar switches from days to months to years (12 a page) through its heading, has a "Today" button, and marks today with a ring as well as bold text. The time picker gets a "Now" button (the slot at or before the current time), scrolls to the selected or current time when it opens, and marks the slot of the current time.
  - The theme toggle is one icon button that cycles through system, light and dark. Its name says the current choice.
  - Buttons (and `summary`) get `cursor: pointer` as a base style.
  - Density is still compact, but slightly less tight: controls are 28 px high (`--spacing-control`, was 24 px), buttons and inputs have a little more horizontal padding, and the shell, cards and dialogs a little more space.
  - The main content is at most 80rem wide, centred, with side margins from the `sm` breakpoint. The header and footer stay full width.
  - Trailing commas need no change: Prettier 3 already writes them (`trailingComma: "all"` is its default).
- **Consequences:** SPEC §11 and `components.md` say "compact, not cramped". The no-JavaScript date and time fields use the browser's own controls and their ISO values. Visual baselines change.

## Libraries

### Yjs 14 release candidates, pinned exactly (2026-12-02)

- **Question:** Yjs 14 (chosen for its attribution support) has no stable release. `@y/y` is at 14.0.0-rc.30, and its companions `@y/protocols` 1.0.6-rc.1 and `@y/codemirror` 0.0.0-4 are pre-releases too. The Yjs 13 packages `y-protocols` and `y-codemirror.next` do not work with 14. Use the release candidates, fall back to Yjs 13 with self-built attribution, or wait?
- **Decision:** use `@y/y` 14.0.0-rc.30 with `@y/protocols` and `@y/codemirror`, each pinned to an exact version. The stack check showed that rc.30 provides everything needed: attribution per accepted update, blame now and at an earlier version, blame after compaction, sync and undo.
- **Consequences:** Yjs stays behind the `AttributionStore` interface. Upgrades of these packages are deliberate, with the attribution and collaboration tests as the gate, until 14.0 is final.

### In-repo IPP encoder (2026-12-02)

- **Question:** which IPP implementation does server-side printing use?
- **Finding:** no npm library is usable:
  - `ipp` cannot be bundled (it uses `arguments.callee`).
  - `@sealsystems/ipp` depends on `moment` (banned here, with a known vulnerability).
  - `ipp-easyprint` wraps it.
  - `ipp-encoder` is unmaintained since 2016.
- **Decision:** a small in-repo RFC 8010 encoder and decoder, tested against CUPS' `ippeveprinter` as the fake printer.
- **Consequences:** about 70 lines of code to own, listed in `docs/dependencies.md`. Whether to also offer a CUPS `lp` backend stays open (Q13).

## Previously resolved

The owner decided these before implementation started. They are repeated here so that this file is the complete record.

- **Q1, name and licence:** the app is called Tingbok (identifier `tingbok`). The licence will be decided later. Until then the repository has no `LICENSE` file, no licence field and no licence headers.
- **Q2, binary storage of the collaboration log:** the Yjs update log and document states are stored as binary (`bytea`). The rule that file data never goes into the database is about uploaded files only.
- **Q3, Yjs version:** Yjs 14 is used, with authorship attribution through its IdMap/attribution manager.
- **Q4, permissions:** the v1 permission matrix uses four levels: `public`, `internal`, `editorial` and `manage`. An empty `public` list means every authenticated user. `GROUPS_REFRESH_INTERVAL_SECONDS` defaults to 300 and `GROUPS_MAX_AGE_SECONDS` to 3600 (raised to 86400 on 2026-12-03, see "Groups are kept fresh by a background refresh").
- **Q5, groups claim:** the OIDC groups claim is `groups`. Keycloak is the reference provider, documented and covered by a scheduled Keycloak test. The implementation stays generic OIDC.
- **Q7, attachment limits:** attachment limits are admin settings. The defaults are 25 MB per file, and documents, images and archives as the allowed types.
- **Q9, changelog:** the changelog is English only. It is kept in `CHANGELOG.md` and published as GitHub Release notes. There is no changelog page and no in-app display.
- **Rate limiting:** better-auth rate limiting uses `rateLimit.storage: "database"`, so the limits hold across several instances.
- **Q15, plugin SDK distribution:** the plugin SDK is not published to a package registry in v1. It stays packageable (CI job `sdk:pack-smoke`), and its tarball is attached to every GitHub Release.
- **Hosting:** the project lives on GitHub. GitHub Actions runs CI and releases, images go to GHCR, and release notes and assets (SBOM, packed SDK) go to GitHub Releases. Release flows authenticate with a fine-grained personal access token, `RELEASE_TOKEN`.
- **Internationalisation:**
  - An in-repo MessageFormat 2 compiler is used instead of Paraglide.
  - Every locale that any string exists in is selectable, and its coverage is shown.
  - Plugins may translate messages they do not own. The most recently enabled plugin wins.
  - The fallback order is: the locale, its parent locales, `en`, `de`, then the alphabetically first locale.
  - Core and built-in plugins stay complete in `en` and `de`.
  - `I18nKey` is a message reference.
  - Per-locale loading is built in Phase 1 right after the basic compiler.
- **Q29, search:**
  - `builtin:search` is part of v1 and uses a push model: providers push entries to it, and it never knows their kinds.
  - Text in internal scopes is indexed as a separate internal entry per source and is found only by readers allowed to read it.
  - The text-search language is a meeting type setting, defaulting to the instance locale.
  - Anonymous visitors may search the public version of published protocols whose type allows anonymous reading.
  - Protocols are indexed in every status from their current text. Plugins read protocol content through the core `ctx.protocols` reader.
  - People and people groups (display name and handle) are findable by every signed-in user.
  - People, todos, motions and attachment file names are indexed in v1.
- **Q30, SEO:**
  - Meta tags, Open Graph and JSON-LD are core features, always emitted on public pages.
  - `noindex` resolves protocol → meeting type → instance (`SEO_NOINDEX`: optional, unset means indexable). The most specific explicit value (`index` or `noindex`) wins, and plugins may override the result in either direction.
  - The protocol level is a protocol setting, not part of the Markdown. Editorial users can change it at any time, including after publishing.
  - `noindex` also covers the protocol's PDF and public attachments (`X-Robots-Tag`) and removes the protocol from `sitemap.xml`. It does not remove the protocol from the anonymous in-app search.
  - Site name, description and share image are admin instance settings.
  - `robots.txt` and `sitemap.xml` are generated.
  - JSON-LD is a `Report` about an `Event` within a `CreativeWorkSeries`, plus `BreadcrumbList`, `WebSite` and `Organization`.
  - The page description is generated from metadata and public agenda titles, never from body text.
  - Private responses are always `noindex, nofollow`.

## Jobs (P2-8)

### The migrating login installs the job queue; the app login works it (2026-12-05)

- **Question:** the job queue (pg-boss) needs a schema and queues, which need DDL. Which login installs them, and which login runs the jobs and enqueues inside request transactions?
- **Decision:** the migrating login (`DB_MIGRATE_USER`, or `DB_USER` when it is not set) installs the queue at every startup, under an advisory lock, in the same way as the core migrations. When the migrating login is a different one, the app login (`DB_USER`) is granted what enqueueing and working need on the `pgboss` schema: usage, `SELECT, INSERT, UPDATE, DELETE` on its tables, sequence usage and `EXECUTE` on its functions. Nothing at runtime needs DDL.
- **Consequences:** the app login can enqueue inside its transactions without DDL rights (ADR 0022 is kept). A deployment with a separate migrating login needs that login to create the `pgboss` schema once. Details in ADR 0025.

### The daily audit purge runs at 03:30 in the instance time zone (2026-12-05)

- **Question:** when does the daily job that purges audit entries older than `AUDIT_RETENTION_DAYS` run?
- **Decision:** every day at 03:30 (cron `30 3 * * *`) in the instance time zone (`TZ`, or the system zone). It is scheduled only while `AUDIT_RETENTION_DAYS` is set; without it, the job does nothing.
- **Consequences:** the job runs once across all instances, because the queue fires the schedule. Operators who want another time change the job's schedule in the code (the setting is not configurable yet).

## Stored files (P2-9)

### The storage settings use the `STORAGE_` prefix (2026-12-05)

- **Question:** SPEC §13.1 requires "storage settings" without naming them. Which variables configure storage, and how is the backend chosen?
- **Decision:** `STORAGE_BACKEND` is `local` (default) or `s3`. For `local`: `STORAGE_LOCAL_DIR`, required, with no default (a shared volume in several instances). For `s3`: `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY` (a secret: value, `_FILE` or `SECRETS_DIR`) and `STORAGE_S3_FORCE_PATH_STYLE`. Startup fails when a required value is missing.
- **Consequences:** the secret is listed in `SECRET_NAMES`, declared in `src/env.ts` with its `_FILE` form, marked in `.env.example` and listed in the README. The variables are documented in the README's environment reference.

### The S3 adapter uses the AWS SDK for JavaScript v3 (2026-12-05)

- **Question:** which S3 client goes into the S3 adapter: the official AWS SDK v3 (`@aws-sdk/client-s3` with `@aws-sdk/s3-request-presigner`), or a small SigV4 signer over `fetch`?
- **Decision:** the official SDK v3. Both packages are devDependencies, because Vite bundles them.
- **Consequences:** no line in `docs/dependencies.md` is needed. Requests do not go through the SSRF-guarded fetch wrapper, because the endpoint is set by the operator, never by a user. The SDK's own retries and timeouts apply.

### Links to local files are HMAC-signed, keyed from `SETTINGS_ENCRYPTION_KEY` (2026-12-05)

- **Question:** the local-disk adapter has no URLs of its own. How are signed links made? Options: expiring HMAC links served by an app route, keyed from `SETTINGS_ENCRYPTION_KEY`, or a new `STORAGE_SIGNING_KEY` secret.
- **Decision:** expiring HMAC links, `/storage/<token>`, verified by an app route. The key is derived from `SETTINGS_ENCRYPTION_KEY`, so no new secret exists. This is the same approach as the earlier decision on the better-auth secret.
- **Consequences:** changing `SETTINGS_ENCRYPTION_KEY` invalidates open links as well as signing everyone out. The S3 adapter uses the SDK's presigned URLs instead.

### Cleanup grace periods are 1 hour for pending uploads and 24 hours for unreferenced objects (2026-12-05)

- **Question:** how long do the cleanup jobs wait before they remove a stale `pending` row with its objects, and an object that matches no row?
- **Decision:** `STORAGE_PENDING_GRACE_SECONDS` defaults to 3600; `STORAGE_ORPHAN_GRACE_SECONDS` defaults to 86400. Both are environment settings.
- **Consequences:** an upload that takes longer than the pending grace period loses its reference. An object is never removed inside the orphan grace period, even when no row names it.

### `stored_file` has no owner column (2026-12-05)

- **Question:** SPEC §3.6 A4 lists an owner for `stored_file`, and the §5.1 column list does not. Should the table have an owner?
- **Decision:** no. The table has the columns of SPEC §5.1 (`id`, `storage_key`, `state`, `size`, `sha256`, `mime`, `kind`, `created_at`, `delete_after`). Ownership is known through the row that references the file.
- **Consequences:** access checks go through the referencing protocol, template or plugin, never through the file's own record.

### Upload limits are passed in by the caller (2026-12-05)

- **Question:** where do the upload size and MIME limits come from before the admin settings exist (Q7: 25 MB per file; documents, images and archives)?
- **Decision:** the upload helper receives `{ maxBytes, mimeTypes }` from its caller. P2-9 provides the defaults as constants and the checks. The admin settings arrive with the attachments task (P6-6), which passes its values in.
- **Consequences:** the helper has no settings of its own, and no admin setting is added by P2-9.

### The S3 contract tests run against adobe/s3mock, not MinIO (2026-12-05)

- **Question:** the plan names MinIO as the S3 server for the tests. Its image cannot be pulled (`minio/minio` on Docker Hub and `quay.io/minio/minio` both answer "access denied"). Which S3 server runs the adapter's contract tests?
- **Decision:** `adobe/s3mock` (Apache 2.0). It was checked locally: it starts, creates a bucket, accepts an object and serves it back. The alternatives were SeaweedFS and RustFS; both pull, but neither was run.
- **Consequences:** the mock does not verify request signatures. Presigned-URL tests therefore check the URL the SDK produces (its host, key, expiry and signature parameters) and fetch it from the mock, but they cannot prove that a server would reject a bad signature. The adapter's behaviour otherwise follows the S3 API. A real MinIO or S3 bucket can be used later through the same contract suite with a configuration change. The contract suite is written against the S3 API only.

### The signed-link route comes with its first consumer (2026-12-05)

- **Question:** should P2-9 add the HTTP route `/storage/<token>` that serves a committed file through a signed link, or only the signing and verification in code?
- **Decision:** only the signing and verification in code. The route arrives with the first consumer, attachments (P4-13 and P6-6), which adds the access checks and the confidentiality tests that a file route needs.
- **Consequences:** P2-9 serves no file to users. The signed links it produces are verified in code and by the contract tests. The ADR's statement about the route is updated accordingly.

### The cleanup's cross-instance test waits for P2-14 (2026-12-05)

- **Question:** the rules require a multi-instance test for shared state, and the stored-file cleanup jobs are shared state. There is no upload route yet, so the test would seed rows directly and wait for the cron schedule. Should P2-9 write that test now, or defer it?
- **Decision:** defer it to the multi-instance harness (P2-14). P2-9 keeps the two-connection race test in the integration layer, which covers the compare-and-set on `pending` rows and the conditional delete of `deleting` rows. P2-14 adds the cross-instance check of the cleanup jobs, where the cron-once check of P2-8 already lives.
- **Consequences:** until P2-14 lands, the cleanup is proven across two database connections but not across two running instances. P2-14 must add that test before the storage journey is complete.

## Observability (P2-10)

### The bus checks of P2-10 wait for the bus (2026-12-05)

- **Question:** P2-10's acceptance includes bus checks (a stopped heartbeat fails `/readyz` on that instance; queue usage gives `bus: degraded`), but the bus is P2-11, which the plan lists after P2-10. How should the order be handled?
- **Decision:** P2-10 is built now without the bus. The bus parts of `/readyz` and `/metrics` (heartbeat, `degraded`, reconnects, messages per channel) are added by P2-11, and P2-11's acceptance tests cover them. The P2-10 acceptance items about the bus are marked as deferred to P2-11.
- **Consequences:** until P2-11 lands, `/readyz` has no bus check and `/metrics` has no bus series. The plan's order is kept, and no stub bus interface is added.

### `/metrics` needs a token and is absent without one (2026-12-05)

- **Question:** what is the metrics token setting, and what does `/metrics` do when it is unset?
- **Decision:** `METRICS_TOKEN` is a secret (its value, `_FILE` or a file in `SECRETS_DIR`). A request needs `Authorization: Bearer <token>`, compared in constant time. Without a token configured, `/metrics` answers 404, so nothing is exposed by default. A missing or wrong token gets 401.
- **Consequences:** the variable is listed in `SECRET_NAMES`, declared in `src/env.ts` with its `_FILE` form, marked in `.env.example` and listed in the README. Operators who scrape metrics set the token and give it to the scraper.

### The storage check in `/readyz` looks at the directory only (2026-12-05)

- **Question:** what should the storage check in `/readyz` do? The P2-9 progress note says it belongs to P2-10.
- **Decision:** for the local backend, the check confirms that the directory exists and is writable (`access(2)`, with no probe file). It runs on each request. The S3 backend reports `unknown` and makes no network call from the probe. The answer names no path.
- **Consequences:** a read-only or missing volume makes the instance not ready. A full disk or a broken write is found only when an upload fails.

### Instance IDs are generated per process, with an optional override (2026-12-05)

- **Question:** how is the instance ID generated, and how is the request ID formed?
- **Decision:** each process generates a UUIDv7 at startup, which every log line carries as `instance`. `INSTANCE_ID` (optional, letters, digits, `.`, `_` and `-`, at most 64 characters) sets a stable name instead. Each request gets a new UUIDv7 as `requestId`, returned in the `X-Request-Id` response header. An incoming `X-Request-Id` is used only when it passes the same format check; anything else is replaced, so log lines cannot be forged.
- **Consequences:** the instance ID is for logs and, later, the bus origin field. It is not business state. Restarting an instance without a fixed `INSTANCE_ID` gives it a new name.

### The locale helper is an SDK contract until the plugin context exists (2026-12-06)

- **Question:** user-addressed output needs `ctx.auth.localeOf(userId)`, but the SDK does not yet define a plugin context. Should this task introduce the context, defer the helper, or establish its API now?
- **Decision:** export the `Auth` interface from `@tingbok/plugin-sdk/auth` with `localeOf(userId): Promise<string>`, and implement the host-side lookup against the user table. A future plugin context will inject that implementation as `ctx.auth`.
- **Consequences:** the helper contract and lookup are usable and tested now without pre-empting plugin-runtime architecture. Until that runtime lands, no `ctx.auth` object is constructed.
- **ADR:** [ADR 0028](adr/0028-sdk-auth-locale-contract.md).

## Bus (P2-11)

### Cache invalidation names topics as strings (2026-12-06)

- **Question:** what does `invalidatedBy` take in `cached(key, loader, { invalidatedBy })`: topic strings or a predicate over the message?
- **Decision:** one topic string or an array of them. A writer publishes the topic as the payload of a `cache` message in its transaction; every instance drops the entries that name it.
- **Consequences:** invalidation is self-describing at the writing side and the payload stays a plain reference. Finer matching (for example per key) is done with more specific topic names.
- **ADR:** [ADR 0029](adr/0029-bus-over-postgresql-listen-notify.md).

### The first resync reaches handlers added after startup (2026-12-06)

- **Question:** the `Bus` interface has no `start()`, and callers register `onResync` handlers after the bus is up. How does a handler see "after the first connect"?
- **Decision:** `createBus` is asynchronous and resolves once the instance listens (the instance exits otherwise). A handler added to a bus that is alive also runs once, soon after it is added; after that it runs on every reconnect. The interface stays as specified.
- **Consequences:** callers need no ordering between registering handlers and starting the bus. A handler must tolerate one extra call at registration, which re-reading versioned state does by definition.
- **ADR:** [ADR 0029](adr/0029-bus-over-postgresql-listen-notify.md).

### The access-list cache listens to the bus and `invalidateTypeAccess` takes the transaction (2026-12-06)

- **Question:** P2-4 decided that the bus task wires the access-list cache's invalidation to bus messages. What changes for the writers?
- **Decision:** `startPermissions` subscribes to the `cache` topic `type-access` and to resyncs (the instance's bus by default; tests may pass none). `invalidateTypeAccess(tx)` now takes the writing transaction: it drops the local cache at once and publishes the topic in that transaction, so every instance drops it when the transaction commits. The 30-second time to live stays as the safety net.
- **Consequences:** no writer exists yet, so nothing else changes. The first one calls `invalidateTypeAccess(tx)` in its transaction.

## Plugin SDK (P3-1)

### SemVer helpers use the `semver` package (2026-12-06)

- **Question:** implement SemVer versions and range checks in the SDK, or use a library?
- **Decision:** the `semver` package (node-semver), a `devDependency` of the app (Vite bundles it) and a peer dependency of the SDK.
- **Consequences:** exact node-semver range and pre-release behaviour, no in-repo parser to maintain. An external plugin installs `semver` beside the SDK.

### Document-format types are structural stubs in the SDK (2026-12-06)

- **Question:** the syntax contribution refers to the document format's tree, diagnostic and context types, which the format engine defines later. What does the SDK declare now?
- **Decision:** minimal structural types in the SDK (`SyntaxNode`, `SyntaxRoot`, `Diagnostic`, the contexts, `QuickFix`), with no new type dependency. The format engine refines them in place.
- **Consequences:** plugins can already be typed against the contribution contract; the stubs may gain fields (not lose them) when the engine lands.

## Still open

Each open question is written out with its context, options and recommendation in `docs/open-questions.md`.

| # | Question | Blocks | Proposed answer |
| --- | --- | --- | --- |
| Q6 | Public URL scheme for published protocols | P7 | `/p/<type short name>/<slug>` |
| Q12 | Calendar providers beyond CalDAV (Google, Microsoft Graph) | P8 | CalDAV only |
| Q13 | Printer backend: besides IPP (in-repo encoder, decided above), also a CUPS `lp` backend? | P8 | IPP only |
| Q14 | Agenda-lock strictness in v1 | P9-3 | soft lock first, enforcement in the same phase |
| Q18 | "Upcoming" block at publish: capture the events into the document, or always show live calendar data | P8-4 | capture at publish |
| Q19 | Calendar-side changes to events the app pushed: overwrite at the next app-side change, or leave them and only flag them | P8-2 | overwrite, flag in the UI |
| Q20 | People and people-group handles: immutable once created, or renamable with alias redirects | P8-0 | immutable; archive and create a new person or group |
| Q21 | Data protection for people: what "forget" does to names inside already published protocols | P8-0 | anonymise the registry only; published text stays |
| Q22 | People-group members: persons only, or also SSO groups mirrored or resolved live | P8-0 | persons only; people groups grant no permissions and are not mirrored from SSO |
| Q23 | Majority placeholder `M` in motion votes: allowed per meeting type, per category, or both | P8-6 | both, each off by default; allowed only if the type and the category allow it |
| Q24 | Owning meeting type of todos and motions: fixed to the type of the first occurrence, or an explicit movable field | P8-5, P8-6 | derived from the first occurrence and fixed |
| Q25 | Todo reminders after creation: which creation date, and the default | P8-5 | protocol date of the first occurrence; default `[7]` days |
| Q26 | One-off todo reminder `remind`: relative offsets resolved from the first draft instant; past instants skipped with a warning; opt-outs honoured | P8-5 | as stated |
| Q27 | Protocol lifecycle: publish only from `draft`; reopening; when `drafted_at` is set; when items follow the text | P6-10, P8-5 | publish only from `draft`; reopening allowed; `drafted_at` set once; items update only at compile or publish |
| Q28 | People plugin: groups inside `builtin:people` or a separate plugin; dependency kinds; todo targets and attendance guests as people | P8-0, P8-1, P8-5, P8-6 | groups inside `builtin:people`; required for attendance, optional for todos and motions; targets and guests become people and people groups |

## Outbox (P2-12)

### Deliveries are tracked in their own table (2026-12-06)

- **Question:** track a handler's delivery in a table of ours, or rely on the job queue's dead-letter queue alone?
- **Decision:** a table, `outbox_delivery`, with one row per event and handler (pending, delivered or dead, attempts, last error). The job queue still retries; a delivery becomes dead after its last attempt.
- **Consequences:** dead letters can be listed with their event and redelivered, and a repeated job skips finished work. Costs one more table and one row per delivery.
- **ADR:** [ADR 0030](adr/0030-transactional-outbox.md).

### Redelivery is a server function in this task (2026-12-06)

- **Question:** which surface does the administrator's redelivery get in this task?
- **Decision:** server functions only (`deadDeliveries()`, `redeliver(id)`), tested. The remote function and the page come with the admin area.
- **Consequences:** nothing is exposed to users yet.

### Events are removed after seven days; the typed seams stay (2026-12-06)

- **Question:** how long are delivered events kept, and are the existing typed seams (`auth.login`, `user.*`, `group.changed`) rewired now?
- **Decision:** a daily job removes events dispatched more than seven days ago that have no open delivery; dead ones stay. The seams stay as they are (logging only) and the hooks engine connects them to `emit`.
- **Consequences:** the tables stay small. The seams keep their transaction parameter, so the switch is local.
- **ADR:** [ADR 0030](adr/0030-transactional-outbox.md).

## Plugin registry (P3-2)

### Conflicts, route paths and the enablement wiring (2026-12-06)

- **Question:** the plan asks for conflict detection over permissions, syntax registrations and route paths, and for the permission closure to be rebuilt on every enable/disable on all instances. The manifest declares no routes, and no store for the enabled set exists yet.
- **Decision:** `resolvePlugins` takes each installed plugin's manifest plus an optional list of the full page paths its client entry registers, and blocks the plugin that comes later in startup order when it claims a permission id, block language or alias, abbreviation name, checkbox character, inline trigger, identity namespace (an `attach` is no claim), lint rule id or route path that an earlier running plugin holds. `PluginRegistry.apply(requested)` resolves and calls `rebuildPermissionRegistry`.
- **Consequences:** routes are namespaced per plugin, so a route conflict can only arise inside one plugin until a route list comes from the client build (P3-3). The enabled-set store and the bus message that makes every instance call `apply` belong to the tasks that add the enable/disable action (P3-9); the multi-instance test for the derived grant follows with them.


## Document format (P4-1)

### The wiki-link `[[T-17]]` is an in-repo micromark extension (2026-12-06)

- **Question:** the plan asks for an in-repo wiki-link extension, but the specification also says that the dialect uses one existing wiki-link extension and no custom tokenizer. Which one?
- **Decision:** an in-repo micromark extension with its mdast handlers, which tokenizes `[[target]]` (a non-empty target without `[`, `]` or line endings). It is not a third-party package.
- **Consequences:** this is an exception to the "no custom tokenizer" rule, and it is recorded here so that the rule is not applied again without thought. The existing packages `micromark-extension-wiki-link` (0.0.4, released 2022) and `mdast-util-wiki-link` (0.1.2, 2023) are not maintained, and their output would have to be checked for round-trip anyway. The extension is small and covered by property tests. No new runtime dependency.
- **ADR:** [ADR 0031](adr/0031-in-repo-wiki-link-extension.md).

## Fence blocks (P4-3)

### The diagnostic catalogue (P4-14) comes before fence blocks (P4-3) (2026-12-06)

- **Question:** P4-3 needs the diagnostic types and the core rule catalogue for the `core/lint-crashed` path of a throwing `lintBody` hook. The task order puts P4-14 before P4-3, but P4-14 is still open. Should P4-3 wait for it, or go first with the diagnostic messages added later?
- **Decision:** P4-14 is implemented and merged first, then P4-3 on top of it.
- **Consequences:** the task order holds. P4-3 is tested against the real core catalogue, and no interim diagnostic message is needed.

### A fence with a broken front matter is a block node that carries the error (P4-3) (2026-12-06)

- **Question:** a registered fence whose YAML front matter does not parse (for example broken indentation): what does the parser produce? Parsing never throws, and schema failures are `core/schema-invalid` lint diagnostics, but a YAML syntax error has no stated representation.
- **Decision:** the fence becomes a block node of its registered type with no parsed data. The raw front matter and the YAML error are kept on the node. Lint reports `core/schema-invalid` for it.
- **Consequences:** the content survives serialisation byte for byte, and the diagnostic names the right problem. A plain code node would have reported `core/unknown-block`, which is misleading for a registered type.

### A fence with more than the type name in its info string is plain code (P4-3) (2026-12-06)

- **Question:** a fence whose info string holds more than the type name, such as ```` ```motion M-4 ```` or ```` ```motion extra ````, because IDs live in YAML only. Does it count as a block of that type?
- **Decision:** no. Only an info string that is exactly a registered type name or alias makes a block. Any other info string stays a code node with the whole info string as its language.
- **Consequences:** nothing is silently accepted or dropped. The fence stays code, and lint reports it through the unknown-block rule (`core/unknown-block`), so the author sees it and corrects it.

### Fence blocks are recognised only at the top level of a document (2026-12-06)

- **Question:** a fence inside a list item or a block quote has content lines that carry the container's prefix, so the offsets of its body would point at the prefix. Should such fences be blocks at all?
- **Decision:** no. Only fences that are direct children of the document become blocks. A fence inside a list item or a block quote stays a code node with its language and content.
- **Consequences:** every block offset is exact. Lint reports a registered type inside a container through the unknown-block rule (critical), so it blocks publishing until it is moved to the top level. Container support can be added later with the nesting rules (P4-12), with per-line offset tables.

## Plugin build (P3-3)

### The sample plugin is test-only (2026-12-06)

- **Question:** how does the sample plugin in `tests/fixtures` get into the build? `plugins.config.ts` (the tracked list of built-ins) does not exist yet, and the acceptance criterion says the sample is picked up in dev and build.
- **Decision:** the sample is compiled in only when `TINGBOK_TEST_ROUTES=1`, like the French message fixture and the e2e permission fixture. Development and production builds stay clean.
- **Consequences:** the e2e build and the build tests exercise the sample; production and the image never contain it.

### One migration folder per plugin (2026-12-06)

- **Question:** the task calls for "merged migration folders", but the design gives each plugin its own migrations table in its own schema. Which shape does the build emit?
- **Decision:** `virtual:plugins/migrations` lists each plugin's own `drizzle/` folder, in `plugins.config.ts` order. Nothing is merged.
- **Consequences:** P3-5 runs each plugin's migrations under its own table and schema, as the design says.

### The plugin id is declared in `package.json` (2026-12-06)

- **Question:** the manifest imports `./i18n.gen.js`, and the generated message keys carry the `plugin_<ns>_<name>_` prefix. The build must know a plugin's id before it can evaluate the manifest. Where does the id come from?
- **Decision:** a `tingbokPlugin.id` field in the plugin's `package.json`, next to `manifest`, `server` and `client`. The build reads it statically and checks that the manifest's `id` is the same.
- **Consequences:** the `tingbokPlugin` object is one field larger than the design lists. Workspace folders and npm packages use the same shape.

### Route lists are deferred to P3-7 and P3-8 (2026-12-06)

- **Question:** P3-2 says the route list of a client entry "comes from the client build (P3-3)". But `ClientContext.route()` registers pages only when `setup` runs, so the build cannot read them without running client code.
- **Decision:** P3-3 emits no route list. Route conflicts are checked when a plugin's client setup registers its pages (P3-7 and P3-8). This departs from P3-2's note.
- **Consequences:** the route-conflict check of P3-2 stays inactive until P3-7 and P3-8 connect it.

## Hooks engine (P3-4)

### `permission.check` handlers are synchronous (2026-12-06)

- **Question:** `permission.check` is deny-only, but the permission policy (`can`, `filter`, `accessLevel`) is synchronous. How does a handler run?
- **Decision:** handlers are synchronous and return `false` to deny or `undefined` to leave the decision to the rule. The SDK types the point's handler without a promise.
- **Consequences:** a deny hook cannot do I/O; a plugin keeps the data it needs in memory, refreshed over the bus. A handler that throws or returns a promise denies (fails closed).
- **ADR:** [ADR 0033](adr/0033-hooks-engine.md).

### `group.changed` carries one user's change (2026-12-06)

- **Question:** the SDK declared `{ group: string }`, but the groups snapshot emits one event per user change. Which payload?
- **Decision:** `{ userId, groups, added, removed }`; the SDK type changes to match.
- **Consequences:** a plugin that reads one group's membership filters the `added` and `removed` lists.

### `auth.login` is recorded by a database trigger (2026-12-06)

- **Question:** better-auth creates the session after its transaction has committed, so no transaction is open for the outbox event. How is the event recorded?
- **Decision:** a trigger on the session's insert writes the `core:auth.login` outbox row in the same transaction (migration `auth-login-outbox`), as the sign-in audit entry does.
- **Consequences:** the event exists exactly when the session does. The per-minute dispatch delivers it, so handlers run within about a minute of the sign-in.

### Plugins can fire their own points through `hooks.run` (2026-12-06)

- **Question:** the SDK's `Hooks` could register handlers for a point a plugin defines, but could not fire it.
- **Decision:** `run(point, payload, options?)` is added to the SDK's `Hooks`: a before point returns the patched payload, a resolve point its first value, a wrap point the result of `inner`, and an after point records its event in `options.tx`.
- **Consequences:** this extends the plugin contract; the plugin API snapshot (P3-11) records it.

### Hook failures: before fails the action, resolve skips, deny fails closed (2026-12-06)

- **Question (not asked; implementation detail):** what happens when a hook handler throws or times out?
- **Decision:** a `before` handler's error or timeout fails the operation, so a check cannot be skipped by accident. A `resolve` handler's error or timeout is logged and skipped, so one plugin cannot break a resolution. A deny-only handler's error denies. Every call has a 5-second timeout.
- **Consequences:** `docs/adr/0033-hooks-engine.md` records the reasons.

### An after handler's last failure is audited (2026-12-06)

- **Question (not asked; implementation detail):** the spec asks for an audit warning when a dead letter is recorded. Which entry?
- **Decision:** `core:hook.failed` with the point, the owner, the handler name and the error (500 characters at most), written on the instance's pool as a system entry.
- **Consequences:** a dead letter is visible in the audit log; a failure to write the entry is logged and does not change the delivery.

## Split parsing (P4-1a)

### Cross-item references: exact blocks with narrow stand-ins (2026-12-06)

- **Question:** the split path must equal the full parse, but a block parsed on its own turns `[foo]` and `[^1]` into plain text when their definition sits in another agenda item (checked with the parser: the block `## A` alone gives text, the whole document gives a link reference). A cache keyed by the block's text and the registry fingerprint cannot capture that. Which approach?
- **Options:** (1) exact, with every document definition in each block's key; (2) exact, with only the definitions whose labels the block's text could use; (3) approximate, with cross-item references resolved only in the full parse.
- **Decision:** option 2. Each block is parsed with stand-in definitions for the labels it could use, and its cache entry records which stand-ins it was parsed with.
- **Consequences:** `combine(parseBlocks(t))` equals `parse(t)` exactly, including positions. An edit to one block re-parses that block only (one parser run), unless it changes a label another block uses. An edit to a definition re-parses the blocks whose text uses its label. The rule that an edit re-parses exactly one block holds for every edit that does not change such a label; a definition edit is the exception. Publishing and the full parse are unaffected. The design is recorded in [ADR 0034](adr/0034-split-parsing-with-stand-in-definitions.md).

### Indented fences stop splitting (2026-12-06)

- **Question (not asked; implementation detail):** a fence indented by one to three spaces may sit in a list item, and then the scanner cannot tell where it ends.
- **Decision:** after such a fence opens, the splitter makes no further split. The text stays in fewer blocks, and the result is unchanged.
- **Consequences:** only the editors' granularity suffers, and only in documents with indented fences.

### The interim syntax fingerprint (2026-12-06)

- **Question (not asked; implementation detail):** the cache is keyed by a fingerprint of the syntax registry, which the registry task (P4-2) does not provide yet.
- **Decision:** the fingerprint is the parser version and the status characters. The registry task replaces the status characters with the full contributions.
- **Consequences:** a registry change that does not alter the status characters does not yet clear the cache. The registry task must add its contributions to the fingerprint.

### One cache entry per distinct block text (2026-12-06)

- **Question (not asked; implementation detail):** two blocks can have the same text. The requirement reads one entry per agenda block.
- **Decision:** identical blocks share one entry, because the key is the block's text.
- **Consequences:** the entry count equals the number of distinct block texts. The test checks that count.

## Syntax registry (P4-2)

### `@name` is resolved in a separate pass, not during the parse (2026-12-06)

- **Question:** `@name` resolves through the asynchronous `mention.resolve` hook, but the parser is synchronous and pure (`src/lib/syntax/`, isomorphic, no I/O). Where does resolution happen?
- **Options:** (1) the parser emits an unresolved mention node; a separate async pass, run on the server and handed to the browser with the page data, fills in the resolution and reports `core/ambiguous-mention` and unresolved-name warnings; (2) the caller passes a synchronous resolver table into the parse; (3) no resolution in the syntax layer, each consumer resolves on its own.
- **Decision:** option 1.
- **Consequences:** the parser stays pure and synchronous, and its output is the same whatever the people registry holds. Resolution results travel with the protocol page data, so the editor and the server agree.

### Mention provider priority has four tiers (2026-12-06)

- **Question:** a first draft of the task listed the priority as field owner, protocol providers, user directory. The mention rules also name the people registry (`builtin:people`) between protocol providers and the user directory. Which order?
- **Decision:** field owner, then protocol providers, then the people registry, then the core user directory. The people tier stays empty until `builtin:people` ships (P8-0).
- **Consequences:** nothing changes for users before P8-0. The three-tier list of the first draft was incomplete and is not followed.

### `mention.resolve` and `mention.suggest` collect claims by tier (2026-12-06)

- **Question:** the SDK declares `mention.resolve` as `{ handle }` in first-wins mode with one claim, and `mention.suggest` as `{ query }`. The mention rules need the context `{ name, field?, protocolId, typeId }`, four priority tiers, and an ambiguity warning when two providers of the same tier claim different people. Which contract?
- **Options:** (1) a new `collect` mode: every handler returns its claims or `undefined`, the host groups them by tier, the best tier with claims wins, and two different persons in that tier are ambiguous; (2) keep first-wins and call the hook once per tier with a `tier` value, so ambiguity inside a tier cannot be seen; (3) defer mention resolution to P8-0.
- **Decision:** option 1. Both hook points take that context, and each claim names its tier (field owner, protocol, people registry, user directory) and its provider.
- **Consequences:** the hooks engine gains a `collect` mode (P3-4 contract, recorded in an ADR). A handler that throws or times out is logged and skipped, as for `resolve`. `mention.suggest` also collects. Two providers of the same tier that return the same person are not ambiguous. The people tier stays empty until P8-0.

### The syntax registry checks each contribution as well as the pairs (2026-12-06)

- **Question (not asked; implementation detail):** the registry must reject conflicts; which single-contribution checks belong with them?
- **Decision:** a block type needs a schema; `bare` and `body` must fit; `lintBody` and `bodyText` need a text body; a lint rule ID and its aliases are `<pluginId>/<kebab-case>`; a field named `lint-ignore` or `reason` is reserved. Abbreviation names (the name, or the lang when none is given) are checked among themselves.
- **Consequences:** every rule of the registry contract is enforced at registration, and the list grows with the lint engine (P4-7) without changing the registry's shape.

### Escaped text is not read for tokens (2026-12-06)

- **Question (not asked; implementation detail):** remark drops the backslash of `\@name`, so the text node reads as `@name`. Should the token pass read it?
- **Decision:** no. A text node whose value is not exactly its source stays whole.
- **Consequences:** `\@name` and `\#tag` stay literal, as written. Tokens in the same text node as an escape are not read either; the rule is conservative and the editor sees the source.

### The parse fingerprint covers the triggers, and the parser version moves to 2 (2026-12-06)

- **Question (not asked; implementation detail):** the P4-1a note asked the registry task to add its contributions to the fingerprint.
- **Decision:** the fingerprint holds the parser version, the status characters and each inline trigger (string, pattern source and flags). The block langs and aliases do not change the parse, so they are left out. `PARSER_VERSION` moves to `2` because the core tokens change the parse.
- **Consequences:** a change to a block type's schema does not clear the block cache, and a change to a trigger does. Existing cache entries are cleared by the version change.

## Database isolation (P3-5)

### The migrating login provisions plugins (2026-12-06)

- **Question:** each plugin needs a schema and a login role, which need CREATEROLE. Which login creates them and runs the plugin migrations, given that ADR 0022 grants no login that privilege?
- **Decision:** the migrating login (`DB_MIGRATE_USER`, or `DB_USER` when it is unset) creates each plugin's schema and login role, owns the schema and runs its migrations. The plugin role gets only `SELECT, INSERT, UPDATE, DELETE` on its own schema, re-granted after every run.
- **Consequences:** the migrating login needs CREATEROLE. A deployment with a separate migrator grants it to that login only; `DB_USER` never receives it. In a single-login setup `DB_USER` also needs CREATEROLE, so the app login can create and alter roles. The README documents this, and ADR 0022 gets a note.

### Plugin enablement is tested at the runner, not the enablement store (2026-12-06)

- **Question:** the acceptance criteria say a failed migration keeps the plugin disabled, and two instances enabling a plugin migrate it once. The enabled-set store belongs to P3-9. How does P3-5 meet them?
- **Decision:** P3-5 provides the provisioning and migration functions. A failed migration rolls back and returns a typed error. The two-instance test runs two instances through the migration runner under the advisory lock. The disabled state is asserted in P3-9, when the enabled-set store exists.
- **Consequences:** P3-5 does not add an enablement table or a bus message. Its acceptance is met in full only after P3-9.

### Plugin pools have their own settings (2026-12-06)

- **Question:** what size and idle timeout does each plugin's connection pool get, and which configuration names does it use?
- **Decision:** `PLUGIN_DB_POOL_MAX` (default 2 connections per plugin) and `PLUGIN_DB_IDLE_TIMEOUT_SECONDS` (default 60). Both are documented in the README with the connection budget `instances × plugins × PLUGIN_DB_POOL_MAX`, and with PgBouncer.
- **Consequences:** core's `DB_POOL_MAX` stays as it is. The plugin settings are read only through `src/lib/server/config.ts`.

### Purge relays pending events, then drops the schema (2026-12-06)

- **Question:** what does the purge action do to a plugin's data and to its events not yet relayed?
- **Decision:** the purge runs only for a disabled plugin. It first relays the plugin's pending `_outbox` rows into `event_outbox`, then drops the plugin schema (CASCADE) and its login role, in one transaction. The purge is audited. P3-9 places the action behind `ConfirmDialog`.
- **Consequences:** events the plugin committed before the purge are still delivered, and the whole purge rolls back on a failure. PostgreSQL drops a role that still has open sessions; those sessions have no privileges left, and this instance closes its own pool. Pools on other instances end at their idle timeout.
