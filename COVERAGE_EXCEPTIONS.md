# Coverage exceptions

Tests must cover 100% of the statements, branches, functions and lines in `src/` and `packages/*/src/`. Unit, component and integration coverage are merged before the check. This file lists every exception, with its reason. Nothing may be excluded or ignored without an entry here.

## Excluded paths

These patterns are excluded in `vitest.config.ts` (`coverageExclude`). A tooling test checks that the two lists match.

| Pattern | Reason |
| --- | --- |
| `**/*.d.ts` | Type declarations only; no runtime code. |
| `**/*.test.ts` | The tests themselves. |
| `src/app.html` | The page template; SvelteKit fills it in, and it contains no code. |
| `src/error.html` | The static fallback error page; SvelteKit fills it in, and it contains no code. The e2e tests check it. |
| `src/lib/i18n/generated/**` | Generated message modules; their generator is tested instead. |
| `**/i18n.gen.*` | Generated plugin message modules; their generator is tested instead. |
| `src/plugins/**/messages/**` | A built-in plugin's message files: data, no code; the i18n check covers them. |
| `src/plugins/**/docs/**` | A built-in plugin's user docs (Markdown): no code. |
| `src/plugins/**/drizzle/**` | A built-in plugin's migrations (SQL and snapshots): the integration tests run them. |
| `src/plugins/**/package.json` | A built-in plugin's package file with its `tingbokPlugin` entry: data, no code. |
| `src/plugins/**/api.snapshot.json` | A built-in plugin's generated API snapshot; the `plugin-versions` check covers it. |
| `src/routes/\(test\)/**` | Test-only routes that exist only in development and e2e builds (`TINGBOK_TEST_ROUTES=1`); they are test code themselves and are exercised by the e2e tests. |

## Inline ignore comments

An inline hint (`/* v8 ignore next -- <reason> */`, `start`/`stop`, `if`/`else`) is allowed only in a file listed in this table, and the comment itself must give its reason after ` -- `. The lint rule `tingbok/coverage-ignore-exception` enforces both. Prefer a test. Use a hint only for code that cannot run in any test environment.

| File | What is ignored | Reason |
| --- | --- | --- |
| `src/plugins/builtin/attendance/StatisticsPage.svelte` | Two `v8 ignore` regions in the template: the fallbacks the Svelte compiler adds to the type and person names, and the update check on each `<option value>`. | The compiler emits them for every interpolated name and option value; they run only with a null name or a re-fetched type list, which the typed, once-loaded data never produces. |
| `src/plugins/builtin/calendar/CalendarPicker.svelte` | One `v8 ignore` region in the template: the fallbacks the Svelte compiler adds to a calendar's name, scope and option value. | The calendars come from the typed server list and are loaded once; the compiler's null path has no second value to run with. |
| `src/plugins/builtin/calendar/Accounts.svelte` | One `v8 ignore` region in the template: the fallback and update check the Svelte compiler adds to each option of a calendar service. | The services come typed from the server and are loaded once; the null path never runs. |
| `src/plugins/builtin/calendar/DatesChoice.svelte` | One `v8 ignore` region in the template: the fallback the Svelte compiler adds to each date's `<option value>`. | The dates come typed from the server, each with the start its rule gives; the null path never runs. |
| `src/plugins/builtin/calendar/UserCalendars.svelte` | One `v8 ignore` region in the template: the fallbacks the Svelte compiler adds to the option values. | The calendars are typed and loaded once; the null paths never run. |
| `src/plugins/builtin/calendar/EventRow.svelte` | One `v8 ignore` region in the template: the fallbacks the Svelte compiler adds to the event's calendar text. | The event data is typed and produced by the calendar's own code; the null paths never run. |
| `src/plugins/builtin/todos/TodoListPage.svelte` | Two `v8 ignore` regions in the template: the fallbacks and update checks the Svelte compiler adds to each status and meeting type `<option>`. | The statuses are a constant and the types come typed from the server; the null paths never run. |
| `src/plugins/builtin/todos/CarryOver.svelte` | One `v8 ignore` region in the template: the fallbacks and update check the Svelte compiler adds to each agenda item's `<option>`. | The agenda is typed and loaded once per opening of the dialog; the null and re-render paths never run. |
| `src/plugins/builtin/search/SearchPage.svelte` | One `v8 ignore` region in the template: the fallbacks the Svelte compiler adds to each result-filter kind's label and `<option>` value. | The kinds are typed and come with the page's data; the null path and the re-render check never run. |
| `src/plugins/builtin/mail/service.ts` | The read-back guard in `queueSend`: a mail queued in the same call is always found again by its key. | The row is inserted or found by its idempotency key just before; the purge removes only mail older than the retention (at least one day), so it cannot remove the row in between. |
| `src/plugins/builtin/printer/PrintDialog.svelte` | One `v8 ignore` region in the template: the update check the Svelte compiler adds to each printer's `<option value>`. | The printer list is loaded once when the dialog opens, so an option is never re-rendered with the same value; the compiler's check has no second path to run. |
| `src/lib/components/RuleActionConfig.svelte` | One `v8 ignore` region in the template: the update check the Svelte compiler adds to each protocol's `<option value>` in the preview's protocol choice. | The protocol list is loaded once when the rule editor opens, so an option is never re-rendered with the same value; the compiler's check has no second path to run. |
| `src/plugins/builtin/meetings/ApprovalPanel.svelte` | Two `v8 ignore` regions in the template: the update check the Svelte compiler adds to each `<option value>` of the approving protocols and of the approval motions. | Both lists are typed and loaded once when the panel opens, so an option is never re-rendered with the same value; the compiler's check has no second path to run. |
| `src/plugins/builtin/motions/MotionCard.svelte` | One `v8 ignore` region in the template: the fallbacks the Svelte compiler adds to each status `<option>`. | The statuses are a constant; the null paths never run. |
| `src/plugins/builtin/motions/MotionCategories.svelte` | Two `v8 ignore` regions in the template: the fallbacks the Svelte compiler adds to each basis `<option>`. | The bases are a constant; the null paths never run. |
| `src/plugins/builtin/motions/MotionTypeSettings.svelte` | One `v8 ignore` region in the template: the fallbacks the Svelte compiler adds to each category's `<option>`. | The categories are typed and loaded once; the null paths never run. |
| `src/plugins/builtin/motions/MotionsPage.svelte` | Three `v8 ignore` regions in the template: the fallbacks the Svelte compiler adds to each meeting type, status and category `<option>`. | The statuses are a constant, the rest comes typed from the server; the null paths never run. |
| `src/plugins/builtin/retention/HoldPanel.svelte` | Two `v8 ignore` regions in the template: the fallbacks and update checks the Svelte compiler adds to each meeting type and protocol `<option>`. | Both lists come typed from the server; the null and re-render paths never run. |
| `src/plugins/builtin/retention/PolicyEditor.svelte` | Two `v8 ignore` regions in the template: the fallbacks and update checks the Svelte compiler adds to each status and meeting type `<option>`. | The statuses are a constant and the types come typed from the server; the null and re-render paths never run. |
| `plugins/ballots/OpenVote.svelte` | One `v8 ignore` region in the template: the fallbacks and update checks the Svelte compiler adds to each motion's `<option>`. | The motions come typed from the server; the null path never runs. |

## Official plugins

The official plugins (`plugins/`) have a coverage gate of their own at 100% (`npm run official:test`), because they are not part of the default build. These patterns are excluded in `vitest.official.config.ts` (`officialCoverageExclude`); a tooling test checks that the two lists match.

| Pattern | Reason |
| --- | --- |
| `**/node_modules/**` | A plugin's own installed dependencies. |
| `**/*.d.ts` | Type declarations only; no runtime code. |
| `**/*.test.ts` | The tests themselves. |
| `**/i18n.gen.*` | Generated message modules; their generator is tested instead. |
| `**/drizzle/**` | A plugin's migrations (SQL and snapshots): the integration tests run them. |
