# ADR 0074: Retention, and plugins that consume datasets

- Status: accepted
- Date: 2026-12-24

## Context

Instances want to delete old data by rule: protocols past an age, accounts nobody uses, people who appear nowhere any more. The dataset contract (ADR 0072) describes what core and each plugin keep, but only core could call it, and no dataset had a purge. The retention plugin is the first plugin that reads and purges data it does not own, and the person data export will be the second.

Forces: a plugin uses only the public SDK; purging other plugins' data is powerful, so an admin must be able to see who may do it; a purge cannot be atomic across two plugins' database connections; several instances run the same jobs; a deletion that follows a wrong setting cannot be undone, except from a backup.

Verified facts:

- `user_group_sync.refreshed_at` is written at every sign-in and at every successful refresh of the groups, which only a request of the user triggers. It is therefore the time an account was last active. The `updated_at` of an account is not: it changes only with the profile.
- Deleting a protocol row left the `stored_file` rows of its attachments and exports `committed`, with nothing linking them. The orphan sweep looks for objects without a row, so nothing ever removed them.
- The tracked items of a deleted protocol are reconciled on the plugins' own connections, which a rollback of core's transaction does not undo.
- Forgetting a person records the old values in the audit log.

## Decision

### Consuming datasets

A manifest may declare **`datasetAccess: "read" | "purge"`** (`purge` includes `read`). The plugin administration shows it. With it, `ctx.datasets` offers, besides `register`:

- `all()`: the datasets of core and of the active plugins;
- `list(key, query)` and `export(key, ids)`, as the runner answers them;
- `titles(key, ids)`: a short name per record, for lists an admin reads;
- `purge(key, { ids, actor, dryRun })`, only with `purge`.

A call without the declared access throws `DatasetAccessError`. A real purge that changed something is audited by the host as `core:dataset.purged` with the plugin, the dataset and the count, besides the entries the handlers write for each record.

A dataset definition gains two optional fields: `title(record)`, the short name; and `bulkExport: false`, which keeps the dataset out of the instance export. A dataset that is only a projection of protocol texts sets it, because ADR 0073 leaves projections out of the export.

### Purges and new datasets

- `core/protocols` deletes. The purge is the ordinary deletion of a protocol (hooks, audit entry, event). A protocol being published, and one whose deletion a `protocol.delete` handler vetoes, is skipped. A dry run leaves out the reconciliation of the tracked items, which is an effect outside its transaction. Deleting a protocol now also marks the files of its attachments and exports for deletion.
- `core/users` deletes. Its age is the last activity (`user_group_sync.refreshed_at`), or the creation of an account that never synced. An account with a session that is still valid is skipped. The deletion is audited and emits `user.deleted`, after which `builtin:people` archives the person.
- `core/stored-files` is new and lists only committed files that nothing links. It deletes, and it is not exported.
- `builtin:people/people` forgets. A forgotten person has no owner any more.
- `builtin:todos/todos`, `builtin:motions/motions` and `builtin:attendance/attendance` are new projections with the owner kinds `person`, `protocol` and `meetingType`. They cannot be purged, because they follow their protocols.

### The retention plugin

`builtin:retention` has one page for administrators (`builtin:retention.manage`). Without a policy it does nothing.

- **Policies.** An age in days per dataset. For a dataset with the owner kind `meetingType`, a policy may be given for one meeting type and then replaces the general one, also with "keep". Protocols have one policy per status (planned, in progress, draft, published). Published protocols are deleted as a whole; published text is never edited.
- **People** are due only when they are archived, or are guests without a handle, and no dataset lists them as an owner.
- **Two phases.** A run marks due records. When the grace period (30 days by default) has passed, a later run checks each record again and purges it. A record that is no longer due loses its mark. An admin can exempt a record, which keeps it until the exemption is lifted.
- **Legal hold.** A hold on a protocol, with a reason, vetoes every deletion of the protocol through the `protocol.delete` hook and keeps every record it owns out of the runs. Only holders of `builtin:retention.manage` set and lift it; both are audited.
- **Runs.** A daily job, or "Run now". One run at a time: a unique index allows one unfinished run, and a run whose lease has ended may be taken over. Every step is idempotent, because the purge commits on another connection than the mark: a run that dies in between finds the record gone and removes the mark.
- **Preview.** The dry run uses the same decision function as the real run, and the purge handlers' dry run.
- **Decisions per dataset.** Every dataset of core and the built-in plugins either can be purged or is listed with a reason why it is exempt. A test fails for a new dataset with neither. A dataset of another plugin that can be purged gets a policy by age; one that cannot is shown as such.

The audit log keeps `AUDIT_RETENTION_DAYS` and the mail log its own setting; the page points to both.

### Forgetting and the audit log

Forgetting a person, by hand or by a policy, still records the old values in the audit log. They stay there until the audit log's own retention removes them, and the guide says so.

## Consequences

- An additive change to the SDK (`datasetAccess`, the calls on `ctx.datasets`, `title`, `bulkExport`).
- Plugins run in the server's process, so `datasetAccess` is a declaration that is enforced on the API and shown to admins, not a sandbox.
- The meaning of `user_group_sync.refreshed_at` is now part of a contract; a test pins it.
- Between the last check and the purge a record may change. The window is one call long.
- Deleting an account removes its name from the history of protocols, as the foreign keys already did.
- Data without a dataset (the mail log, calendars, print jobs) is not covered.
