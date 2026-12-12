# Code style

- **Tabs and double quotes.** Prettier (`useTabs: true`, `singleQuote: false`, `prettier-plugin-svelte`) and `.editorconfig` enforce them. Run `npm run format` to write and `npm run format:check` to check (part of `npm run verify` and the `lint` CI job). YAML keeps two-space indentation (tabs are invalid in YAML). Markdown is not reformatted.
- **Generated files are exempt and never edited by hand:** `src/lib/i18n/generated/`, `**/i18n.gen.*`, Drizzle's `drizzle/*/snapshot.json`, plugin `api.snapshot.json` files, generated migration SQL, `CHANGELOG.md`, `package-lock.json` and build outputs. `.prettierignore` lists exactly these, and a tooling test keeps it in sync.
- **Imports** use the `#lib/...` alias with explicit file extensions (`#lib/server/config.ts`). `$lib` does not exist.
- **Database queries: `db.query` first.** Use the Drizzle relational query API (`db.query.<table>.findMany/findFirst`) whenever it can express the query. Use the SQL-like builder (`db.select()` for aggregates, `GROUP BY` and set operations; `insert`/`update`/`delete` for writes) only where `db.query` cannot. The raw `sql` template and `db.execute` are the last resort (advisory locks, `pg_notify` inside the bus, `ON CONFLICT DO SELECT`, sequences, `FOR UPDATE SKIP LOCKED`, migration DDL). Each use carries a `// raw-sql: <reason>` comment; the lint rule `tingbok/require-raw-sql-reason` enforces it. Prefer typed helpers (`eq`, `and`, `inArray`) over `sql` fragments.
- **Banned APIs** (lint rules): `Date` outside `src/lib/time/interop.ts`; `moment`, `dayjs`, `tailwind-merge`; `process.env.TZ` outside `src/lib/time/timezone.ts`; `setInterval`, cron and in-memory rate-limiter packages in `src/lib/server`; raw `fetch` in `src/lib/server` (use the SSRF-guarded wrapper); hard-coded text in Svelte markup.
- **Configuration** is read only in `src/lib/server/config.ts` (secrets only through its secret helper). Nothing else reads `process.env`, and a database URL never appears in config or logs.
- **Every secret can be given three ways.** A variable that holds anything confidential (a password, key, token, client secret, certificate) is listed in `SECRET_NAMES` in `src/lib/server/config.ts` and declared in `src/env.ts` both as `NAME` and as `NAME_FILE`, and is read only through the secret helper. Admins can then set it as the variable, as a file named in `NAME_FILE`, or as a Docker or Kubernetes secret mounted at `<SECRETS_DIR>/<name>`. Mark it "secret" in `.env.example` and add it to the README's list of secrets. `tests/tooling/secrets.test.ts` checks this.
- **Reuse, don't reinvent, don't contort.** Prefer maintained libraries. When adapting one would mean patching or fighting its internals, write a small extension in the repository instead (a unified/micromark/ProseMirror/CodeMirror plugin). Never fork or monkey-patch a dependency. List such extensions and their reason in `docs/dependencies.md`.

## Commits

- One coherent change per commit, each with its tests. Never a mixed dump of unrelated changes.
- The message starts with the task ID: `P<phase>-<n>: <summary>`. A task may have several commits.
- Docs, the changelog entry (changeset) and README screenshots travel in the same pull request as the change that needs them.
- One branch and one pull request per task, merged with a merge commit (see `.claude/CLAUDE.md`).
