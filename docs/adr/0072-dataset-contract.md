# ADR 0072: One dataset contract for retention, export, import and the person export

- Status: accepted
- Date: 2026-12-23

## Context

Four planned features work on the data that core and the plugins keep: a retention plugin that deletes data past an age, an admin bulk export of all instance data, an import of such an export, and a person data export (GDPR access) that gathers everything held about one person. Each plugin owns its tables in its own PostgreSQL schema (ADR 0036), so none of these features may read another plugin's tables. Without a shared contract each feature would need its own hook per plugin, and every plugin would describe its data four times.

Forces: plugins use only the public SDK; the host must not learn plugin table layouts; several instances run behind one load balancer, so nothing may rely on process-local state; a dry run of a purge or an import must give the same report as the real run; an exported file must have a documented, versioned shape, because an import reads it later, possibly on a newer release; a generic dump of tables and restoring a database are out of scope (that stays `pg_dump`).

## Decision

### Registration

A plugin describes each of its data sets in its server `setup` with **`ctx.datasets.register(definition)`**. The registration key is `<plugin>/<name>`; `name` is a lowercase word (`[a-z][a-z0-9-]{0,62}`), and registering a name twice is refused. Registrations are configuration, built the same way on every instance, and only the datasets of active plugins are used.

A definition has:

- `name` and `label` (an `I18nKey`);
- `owners`: the kinds of owner its records can be listed by, one or more of `person`, `protocol` and `meetingType`;
- `schemaVersion` (a positive integer) and `schema`: a Valibot schema for a record's `data`;
- `list` and `export` (required), `purge` and `import` (optional), and `summarize` (optional).

### Records

A record is:

```ts
{ id: string; at: Temporal.Instant; owners: { person?: string[]; protocol?: string[]; meetingType?: string[] };
  createdAt?: Temporal.Instant; updatedAt?: Temporal.Instant; data: /* the schema's type */ }
```

`at` is the instant the record's age is measured from. Its meaning belongs to the dataset and is documented with it: a protocol's meeting date, an account's last activity, a mail's sending time. `createdAt` and `updatedAt` are optional metadata. A reference (`DatasetRef`) is a record without `data` and the two metadata times. `data` holds JSON values only.

### Handlers

- `list(query, { db })`: one page of references. The query has `limit` (1 to 1000), an optional `cursor` (the previous page's), an optional `owner` (`{ kind, id }`, a kind the dataset declares) and an optional `olderThan` (records whose `at` is earlier). The page has `refs` and a `cursor` when there are more.
- `export(ids, { db })`: the records of these ids; an id that does not exist is left out.
- `purge` (optional): `{ effect, run(ids, { db, actor, dryRun }) }`. The effect is `delete` (the records are gone) or `forget` (the personal data is removed and the record is no longer listed for its person). A dataset with the effect `forget` must declare the owner kind `person`. `run` returns the ids it changed, and an id already purged is skipped, so a repeated run changes nothing.
- `import` (optional): `import(records, { db, actor, dryRun })` returns `{ created, updated, unchanged, errors }` (ids; an error is `{ id, reason }` with an `I18nKey` reason). Importing the same records twice reports them all `unchanged` the second time.
- `summarize` (optional): `summarize(record, { locale })` returns Markdown for a readable summary (the person export).

`db` is a transaction on the plugin's own connection. Every handler is idempotent, because the jobs that call them are delivered at least once.

### The runner

The SDK's server runtime has **`createDatasetRunner({ registrations, transact, reasons })`**. The application and the testkit build it from the same code, and only core calls it in this step. `reasons` are the messages of the import errors the runner reports itself (the SDK's `ui_dataset_record_invalid` and `ui_dataset_record_duplicate`): the application passes its compiled messages, and the testkit passes references whose text is their key, because plain Node loads the runtime and the testkit and cannot resolve message modules. The runner:

- lists the datasets of the active plugins (`all()`), with their label, owners, schema version and what they support;
- runs every handler in one transaction on the owning plugin's connection;
- refuses an unknown or inactive dataset, an owner kind the dataset does not declare, a limit outside 1 to 1000, and `purge` or `import` on a dataset without that handler;
- checks what a handler answers, treating a mismatch as a bug in the plugin and throwing it: references outside the query's owner or age, more references than the limit, exported ids that were not asked for, `data` that does not match the schema (the parsed output is returned), purged ids that were not asked for;
- validates imported records (the envelope and the `data` against the schema) and reports a record that does not match as an error without passing it on. An import with another `schemaVersion` is refused as a whole;
- runs a **dry run** of `purge` or `import` through the real handler and then rolls the transaction back. The handler gets `dryRun: true` so it can skip effects outside the database (stored files, enqueued jobs). The report of a dry run is therefore the report of the real run on the same data.

### Testkit

`createTestHost` exposes the runner as `host.datasets`. `datasetChecks({ setup, dataset })` returns named checks that a plugin's test file runs with `it(check.name, check.run)`. `setup` builds a fresh host with seeded records and names an age cutoff and one owner per declared kind. The checks cover paging without duplicates, the age and owner filters, export against the schema, dry runs that change nothing and report the same as the real run, the purge effect and its repetition, and an export → import round trip that is idempotent.

### Scope of this step

This step adds the contract, the runner, which core reads, and the testkit. No built-in plugin or core data is registered yet: each consumer registers the datasets it needs when it is built. The calls for plugins that consume other plugins' datasets (a retention plugin, the person export in the people plugin), with their permissions, are added with the first such consumer.

## Consequences

- An additive change to the public server context (`ctx.datasets`). Datasets are not plugin exports, so the API snapshots do not change.
- One description per data set serves retention, bulk export, import and the person export. A test can check that every registered dataset has a retention decision, because the registry lists them all.
- The exported shape is documented by the schema and versioned by `schemaVersion`. A later change to a dataset's data shape bumps the version; reading older exports needs an upgrade step, which is decided when the first such change happens.
- Because dry runs roll back, a handler must do all its database writes through the given transaction and must keep outside effects behind `dryRun`.
- Core's own data (protocols, accounts, stored files, the audit log) is registered under the same contract when the bulk export and retention are built, through the same runner.
