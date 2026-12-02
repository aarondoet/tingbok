---
name: add-migration
description: Change the database schema with a generated, forward-only, expand/contract Drizzle migration and test it from scratch and from the previous migration.
---

# Add a migration

Read `.claude/rules/db-atomicity-storage.md` first. How migrations run is described in `docs/adr/0022-database-migrations-and-roles.md`: every instance applies pending migrations at startup under an advisory lock.

1. **Edit the schema** in `src/lib/server/db/schema/` (core) or the plugin's `schema.ts`. Add new tables to the schema index by appending (the index is append-only). Primary keys use `id()` from `#lib/server/db/columns.ts` (UUIDv7) unless the table has a natural key; timestamps use the Temporal column types from `#lib/server/db/types.ts`; column names are written out in snake_case.
2. **Expand/contract only.** A release may add tables, columns (nullable or with a default), indexes and constraints that existing data satisfies, or relax constraints. Dropping, renaming or tightening ships in a *later* release, after all instances run code that no longer needs the old shape. That later change needs a changeset with an `Upgrade:` note.
3. **Generate** the migration with drizzle-kit: `npx drizzle-kit generate --name <short-name>`. It writes `drizzle/<timestamp>_<name>/migration.sql` and `snapshot.json`. Never hand-edit a `snapshot.json`. Review the SQL. Running the command again must print "No schema changes".
4. **Hand-written SQL** (a data backfill, a row, a contract step) goes into its own migration: `npx drizzle-kit generate --custom --name <short-name>`, then write the SQL with a `-- raw-sql: <reason>` comment. Separate statements with `--> statement-breakpoint`.
5. **A contract migration** (drop, rename, tighten) also raises the compatibility record in the same migration, to the code version that no longer needs the old shape (the number of migrations that code shipped):

   ```sql
   -- raw-sql: contract: code before schema version 12 still reads "protocol"."old_title".
   UPDATE "schema_version" SET "compatible_from" = 12;
   --> statement-breakpoint
   ALTER TABLE "protocol" DROP COLUMN "old_title";
   ```

   Older instances then report not ready on `/readyz`. Released migrations are never removed or squashed: readiness counts them.
6. **Privileges.** The app login gets read and write on every core table. If it must have less (for example `SELECT, INSERT` on an append-only log), add the table to `APP_PRIVILEGES` in `src/lib/server/db/migrate.ts` and test it with `useTestRole` (see `migrate.integration.test.ts`).
7. **Invariants in the database:** foreign keys, unique and check constraints, partial unique indexes.
8. **Tests** (integration): migrate from scratch, and from the previous migration with representative data (`migrate.integration.test.ts` shows both). Check new constraints with a violating insert.
9. Run `npm run verify`.
