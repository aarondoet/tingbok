# ADR 0073: Protocol ZIP and instance export

- Status: accepted
- Date: 2026-12-23

## Context

Users want to take one protocol with its attachments out of the app, and admins want a copy of everything the instance holds in a form other software can read. A later import must be able to read both, possibly on a newer release. Backups are not the goal (that stays `pg_dump` and a copy of the storage), and neither is incremental synchronisation.

Forces: internal text leaves the server only through `readProtocolText`, by the reader's level; every instance is stateless and shares one database and one storage; a complete export can hold gigabytes of attachments, so it can neither be built inside a request nor held in memory; the finished file is a full copy of confidential data, so it should exist only as long as it is needed.

Verified facts: `fflate` cannot write archives above 4 GB. `yazl` streams and uses ZIP64 when needed. A single S3 PUT is limited to 5 GB, a multipart upload to 10 000 parts. pg-boss fails a job after 15 minutes unless its queue sets another limit, and it notices a dead worker early only on a queue with a heartbeat.

## Decision

### The protocol ZIP

`GET /protocols/<slug>/export.zip?version=` (linked on the app's protocol page) and `GET /api/v1/protocols/{id}/export.zip?version=` answer one protocol, in every status. `version` is `public` (the default) or `internal`; `internal` without `core:protocol.read-internal` is a 403. The public ZIP holds the public text and the public attachments; the internal one the full text and every attachment. The public page `/p/…` does not offer it.

The ZIP is written while it is sent and never stored. It contains:

- `manifest.json`: `format` (`tingbok-protocol`), `formatVersion` (1), `createdAt`, the app's `version`, the `protocol` (`id`, `slug`, `status`, `type` with `id`, `name` and `shortName`, `date`, `publishedAt`), `texts` (`version` and `path`) and `attachments` (`name`, `access`, `mime`, `size`, `sha256`, `createdAt`, and the `path`, which is `null` when the file is missing from storage). It names no users;
- `protocol.public.md` or `protocol.internal.md`: the Markdown text as `readProtocolText` returns it;
- `attachments/<name>`.

### The instance export

An admin with the new permission `core:instance.export` starts it on the page "Data export". A row in `instance_export` and a job (`core:export/run`) are written in one transaction. A partial unique index allows one queued or running export at a time. The job builds the ZIP in a scratch file, uploads it as a stored file (kind `instance-export`) and commits it with the row. The job may take six hours and is retried twice; its queue has a heartbeat, so the job of a crashed instance starts again within minutes. Each attempt writes its own `run_id`, and only the latest attempt may commit. An export that has not finished 24 hours after it was requested is marked failed.

Contents:

- `manifest.json`: `format` (`tingbok-instance`), `formatVersion` (1), `createdAt`, `version`, `datasets` (`key`, `schemaVersion`, `records`, `path`), `protocols` (their number) and `missingFiles` (stored files whose bytes were gone);
- `data/<source>/<name>.jsonl`: one line per record of each dataset, as the dataset contract defines it (ADR 0072). `<source>` is `core`, or the plugin's id with `:` replaced by `.`;
- `protocols/<slug>/`: the same files as a protocol ZIP, with both texts and every attachment;
- `files/<id>`: the files the core datasets name by `fileId` (template assets, the share image and the favicon).

**Core's data uses the dataset contract.** Core has the datasets `meeting-types`, `protocols` (metadata; the text is in the folders), `users`, `pdf-templates`, `instance-settings` and `plugin-settings` under the source `core`. They run through the same runner. Unlike a plugin's dataset, a core dataset may declare no owner kind, because settings and templates belong to nobody and an account is not a person of the people plugin. `builtin:people` registers `people` and `groups`, and `builtin:meetings` registers `meetings` and `approvals`.

**What is left out.** Passwords, tokens, keys and sealed secrets, sessions, API keys and webhook endpoints. A secret plugin setting is only named as set, and the settings of a plugin that is not part of the build are listed without values, because only its schema says which are secret. Projections rebuilt from the text (todos, motions, attendance, the search index), logs (audit, mail, print) and the version history are left out as well, as are the users' groups, which the identity provider owns, and the calendar accounts.

The export is not a snapshot of one instant: each record is read in its own short transaction, so a change made while the job runs may or may not be included.

### Downloading once

The download is a form POST, so a link on another site or a prefetch cannot use it up. Any admin may download a finished export, until 24 hours after it finished. A download claims the row by compare-and-set (`ready` to `downloading`, with a claim id and a five-minute lease that is extended while bytes flow), so no second download runs beside it. After the last byte is handed to the connection, the row becomes `downloaded` and the file is marked for deletion in one transaction. A download that breaks releases the claim; the claim of a crashed instance ends with its lease. A job every ten minutes expires unused exports and removes finished rows after 30 days. The request, the start of each download and its completion are audited.

### Large files in storage

`Storage` gains `putFile(key, path, { mime })`, which writes a local file without reading it into memory (an addition to ADR 0026). The local adapter copies to a temporary file and renames it. The S3 adapter uses `Upload` of `@aws-sdk/lib-storage`, a multipart upload that the server makes visible only when it is complete, with a part size that grows with the file.

### Job limits

`JobDefinition` gains the optional `timeoutSeconds` and `heartbeatSeconds`, which become the queue's limits. Both are left at the queue's defaults everywhere else.

## Consequences

- The formats are versioned contracts. An addition keeps `formatVersion`; a change that an older reader would misread raises it. A dataset's own shape is versioned by its `schemaVersion`.
- The server knows only that it handed over every byte, not that the browser saved the file. An admin whose browser lost it at the very end creates a new export.
- The instance that runs the job needs scratch space for the whole ZIP in its temporary directory, besides the space in storage.
- An S3 upload cut off by a crash leaves parts that no listing shows. Operators set a lifecycle rule that aborts incomplete multipart uploads.
- A new plugin with data of its own decides whether it registers a dataset; the export then contains it without a change in core.
- `yazl` and `@aws-sdk/lib-storage` are bundled `devDependencies`; `yauzl` reads the archives in tests only.
