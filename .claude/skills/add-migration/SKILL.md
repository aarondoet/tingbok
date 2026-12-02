---
name: add-migration
description: Change the database schema with a generated, forward-only, expand/contract Drizzle migration and test it from scratch and from the previous migration.
---

# Add a migration

Read `.claude/rules/db-atomicity-storage.md` first.

1. **Edit the schema** in `src/lib/server/db/schema/` (core) or the plugin's `schema.ts`. Add new tables to the schema index by appending (the index is append-only).
2. **Expand/contract only.** A release may add tables, columns (nullable or with a default), indexes and constraints that existing data satisfies, or relax constraints. Dropping, renaming or tightening ships in a *later* release, after all instances run code that no longer needs the old shape. That later change needs a changeset with an `Upgrade:` note.
3. **Generate** the migration with drizzle-kit (`npx drizzle-kit generate --name <short-name>`). Never hand-edit `drizzle/meta/`. Review the SQL; hand-written SQL (for example a data backfill) is added in a separate migration file with a `-- raw-sql: <reason>` comment.
4. **Invariants in the database:** foreign keys, unique and check constraints, partial unique indexes.
5. **Tests** (integration): migrate from scratch, and from the previous migration with representative data. Check new constraints with a violating insert.
6. Run `npm run verify`. Migrations run through `node build/migrate.js` under an advisory lock, one instance at a time.
