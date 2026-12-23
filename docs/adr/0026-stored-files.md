# ADR 0026: Stored files behind one `Storage` interface, with a `stored_file` reference row

- Status: accepted
- Date: 2026-12-05

## Context

Attachments, rendered exports, template assets and plugin files are file data. Tingbok keeps file data out of the database: the bytes go to storage, and the database holds one reference row per file in `stored_file`. Several identical instances share one database and one storage, so the storage is either S3-compatible or a POSIX volume mounted on every instance with an atomic `rename`. The local disk is scratch space only.

Storage I/O cannot be part of a database transaction. A crash between a database commit and a file write must therefore never leave a committed row without its file, and must never leave a file that no cleanup can reach. The protocol is:

1. insert `stored_file` with state `pending` and commit;
2. write the bytes under the final storage key (the local adapter through a temporary file and an atomic `rename`, S3 through a single PUT, which is atomic);
3. in the business transaction, record the size and digest, and set `committed`.

Deletion marks the row `deleting` in its transaction; a cleanup job removes the object and then the row. Cleanup jobs run on a schedule. The orphan sweep removes objects that match no row only after a grace period, because an upload may still be in progress.

Two facts shaped the design. The local-disk adapter has no URLs of its own, while the S3 adapter has presigned ones. And the grace periods must cover slow uploads.

## Decision

**Interface.** `src/lib/server/storage/` exports a `Storage` interface with:
- `put(key, bytes, { mime })`: atomic per adapter (a reader sees the whole object or nothing);
- `putFile(key, path, { mime })`: the same for a file on the local disk, streamed instead of held in memory (added with ADR 0073; S3 uses a multipart upload);
- `get(key)`: a readable stream and the size, or a not-found error;
- `delete(key)`: idempotent, a missing object is not an error;
- `list(prefix)`: keys with their last-modified instants, for the orphan sweep;
- `signedLink(key, expiresIn)`: an expiring link produced from the key alone.

Every caller reaches storage through this interface. One factory chooses the adapter from the configuration.

**Adapters.**
- `local`: files live under `STORAGE_LOCAL_DIR`. `put` writes a temporary file under `<root>/.tmp/` and renames it to the final key, so the rename stays on one filesystem. Keys are validated against a character allow-list without separators at the start, empty segments or `..`; the resolved path must stay below the root. Signed links are HMAC tokens over the key and the expiry, keyed with a key derived from `SETTINGS_ENCRYPTION_KEY`. Verifying a token needs no storage access. The app route that serves them comes with the first consumer.
- `s3`: the AWS SDK for JavaScript v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`), both devDependencies because Vite bundles them. Signed links are SDK presigned URLs.

**Keys.** The server generates every key: `files/<uuidv7>` for committed files and `.tmp/<uuidv7>` for local temporary files. A client never chooses a key.

**The `stored_file` table** has the columns `id`, `storage_key` (unique), `state` (`pending`, `committed`, `deleting`), `size`, `sha256`, `mime`, `kind`, `created_at` and `delete_after`. `size` and `sha256` are null while a row is `pending`; a check constraint requires them for `committed`. There is no owner column: ownership is known through the referencing row. Every state change is a compare-and-set update on the expected state.

**Helpers.**
- `beginStoredFile(…)` inserts the `pending` row and commits (step 1).
- `storeUpload(…)` checks the declared MIME type against the caller's policy (`{ maxBytes, mimeTypes }`), reads the body while it counts bytes and stops at `maxBytes`, computes the SHA-256, and calls `put` (step 2). The body is held in memory, bounded by `maxBytes`.
- `commitStoredFile(tx, id, { size, sha256 })` sets `committed` inside the caller's business transaction (step 3). It fails when the row is no longer `pending`, so the business transaction rolls back instead of linking a removed file.

**Cleanup jobs** (core jobs, registered with the queue of ADR 0025, which fires each schedule once across instances):
- `storage:cleanup/pending` runs every ten minutes. It moves stale `pending` rows (older than `STORAGE_PENDING_GRACE_SECONDS`, default 3600) to `deleting` by compare-and-set, so a late commit can no longer succeed.
- `storage:cleanup/deleting` runs every ten minutes. For each `deleting` row it deletes the object, then deletes the row with a conditional delete on `state = 'deleting'`.
- `storage:cleanup/orphans` runs daily. It lists the storage and deletes each object that matches no row and whose last-modified instant is older than `STORAGE_ORPHAN_GRACE_SECONDS` (default 86400). This also removes temporary files left by a crashed local `put`.

Each step is idempotent. Two runs at once are harmless, because deletes of objects are idempotent and row deletes are conditional.

## Consequences

- A crash at any step leaves either a `pending` row, which cleanup moves to `deleting` and removes, or an object without a row, which the orphan sweep removes after its grace period. A committed row always has its object, because the object is written before the business transaction sets `committed`, and cleanup never removes an object of a row that has become `committed`.
- A `pending` row whose upload is still running when cleanup moves it to `deleting` loses its commit: the commit fails and the business transaction rolls back. An upload slower than the pending grace period is therefore refused, not linked.
- The orphan sweep lists the whole storage under its prefix. On S3 that is paid per request, so it runs once a day.
- Signed links are valid until they expire and grant access to whoever holds them. The code that issues a link checks permissions first. S3 presigned links stay valid until they expire even after their row is deleted; local links stop working once the file is removed, because the route that serves them (added later) checks the row.
- Changing `SETTINGS_ENCRYPTION_KEY` invalidates open local links, as it signs everyone out.
- Upload limits belong to the caller. Admin-configurable limits arrive with the attachments task (P6-6), which passes its values in through the same policy.
- Both adapters pass one contract suite. The S3 suite runs against `adobe/s3mock`, which does not check signatures (see `docs/decisions.md`). A new adapter implements the same interface and runs the same suite.
- The upload helper holds the body in memory, so `maxBytes` also bounds the memory of each concurrent upload.
- Operators back up the database with `pg_dump` and the storage separately, as the README describes.
