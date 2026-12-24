# ADR 0075: Person data export, and what a dataset discloses

- Status: accepted
- Date: 2026-12-24

## Context

A person may ask an organisation for everything it holds about them (GDPR, article 15). The dataset contract (ADR 0072) was made for this among other things: each plugin describes its data sets, and `datasetAccess: "read"` (ADR 0074) lets a plugin read them. `builtin:people` is to gather the records about one person into a ZIP.

Forces: the permission is `builtin:people.manage`, which everyone who manages one meeting type holds, so the exporting user may not be allowed to read the internal text of other types; the file is meant to be handed over, so it must not contain other people's data; much personal data belongs to an account and not to a person of the registry; a plugin uses only the public SDK and cannot know which fields of another plugin's record name someone else.

Verified facts:

- `core/users` declared no owner kind, and the sessions, the audit log, the mail log, the calendar accounts and the print jobs had no dataset.
- The todo, motion and attendance records hold text that the app shows only to readers of the protocol's internal version. A reader may see an earlier state of a todo or motion than the stored one, when a later occurrence is internal.
- A record can belong to a person without being about them alone: a group lists every member, and an attendee's record belongs to the people they held a proxy for.
- The retention plugin treats a person as unreferenced when no dataset lists them as an owner. The logs would keep people alive until the logs expire.
- An action holds one of the two connections of its plugin's pool, and the export needs a second one, because other plugins ask the people registry while they answer.

## Decision

### Owners and disclosure

The owner kinds gain **`user`**, the id of an account. `core/users` and `core/plugin-settings` (scope `user`) declare it.

A dataset definition gains the optional **`disclose(record, { db, actor, subject })`**. It answers the record's data as it may be given to `subject` (`{ person?: string[]; user?: string[] }`, every id the person has) by `actor`, still matching the dataset's schema:

- everything that names someone else is removed, and `others` counts how much was removed;
- text that `actor` may not read (the internal version of a protocol) is removed, and `internal` counts it.

A field that can be removed is nullable in the schema. An entry that cannot be resolved to the subject, such as a plain name among a motion's proposers, counts as someone else's.

`ctx.datasets` gains **`disclose(key, { ids, subject, actor, locale })`** for plugins with `datasetAccess: "read"`. The runner exports the records, leaves out those the subject does not own, calls `disclose`, checks the result against the schema, reduces the person and user owners to the subject, and adds the Markdown of `summarize` for the disclosed data. A dataset without `disclose` cannot be disclosed: the export names it as not included and never passes its records on unreduced. `DatasetInfo` says whether a dataset `discloses`.

### New datasets

All of them stay out of the instance export (`bulkExport: false`), so ADR 0073 is unchanged, and none can be purged.

| Dataset | Owners | Contents |
| --- | --- | --- |
| `core/user-groups` | `user` | The groups the identity provider last sent for the account |
| `core/sessions` | `user` | Start, end, address and browser of a session; never its token |
| `core/audit-log` | `user`, `person` | The entries the account made and the entries about the person or the account. Details are disclosed only for entries about the subject |
| `builtin:mail/deliveries` | `person`, `user` | Address, subject, state and times of a mail; never its body, which may hold internal text |
| `builtin:calendar/accounts` | `user` | A user's CalDAV accounts with their calendars; never the password |
| `builtin:printer/jobs` | `user` | The print jobs a user asked for |

**Retention** exempts them all, each for its reason: the groups, sessions and calendar accounts go with their account; the audit log and the mail log are logs with an age limit of their own; the print jobs are never deleted, as before. The owners a log names do not count as references, so a person whom only a log names is still unreferenced, as before.

### The export

The person card of `builtin:people` has "Export data" (`builtin:people.manage`). A person who was merged is exported with all the ids and accounts merged into them; a forgotten person is refused. The ZIP contains:

- `summary.md`: a readable summary in the person's language, else the account's, else the exporting user's, with what was removed, what is not included and what the export does not cover;
- `data/<source>/<name>.json`: the disclosed records of each dataset that has any;
- `manifest.json`: `format` (`tingbok-person`), `formatVersion` (1), `createdAt`, `personId`, `datasets` (`key`, `schemaVersion`, `records`, `path`, `others`, `internal`) and `notIncluded`.

The archive is built in the action and answered to the browser; it is never stored. An advisory lock lets one export run at a time on all instances, because two could wait for each other's connections; a second one is refused as busy. Each export is audited as `person.exported` with the number of records per dataset.

## Consequences

- An additive change to the SDK (`user`, `disclose`, `DatasetInfo.discloses`). A plugin that keeps data about people should implement `disclose` and `summarize`.
- Two users may get different files for the same person. The summary says how many internal texts were left out, and someone who may read them can export again.
- Free text can still name other people, so the guide asks for a look at the file before it is handed over.
- Not covered: the text of protocols, who wrote which part of them, API keys, the text of mails, mails to an address that is not linked to the person, and copies in calendars and backups.
- The datasets are read one after the other in transactions of their own, so the file is no snapshot of one instant.
