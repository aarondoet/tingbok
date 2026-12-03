---
name: add-remote-function
description: Add a SvelteKit remote function (query, command or form) with its Valibot schema file and tests, following the project's validation, permission, transaction and audit rules.
---

# Add a remote function

Read `.claude/rules/remote-functions.md` first. A remote function is a trio: the schema file, the remote file and its tests, plus a server function holding the logic. `src/lib/remote/session.*` is a complete example (a query and a form, with the sessions page using them).

**File names:** SvelteKit treats every file whose name starts with `remote.` or contains `.remote.` as a remote module, and refuses any export that is not a remote function. So only `<topic>.remote.ts` may match; name its tests `<topic>.test.ts` or `<topic>.integration.test.ts`, never `<topic>.remote.test.ts`, and never name another file `remote.ts`.

## 1. The schema: `src/lib/remote/<topic>.schema.ts`

The client imports this file (for `form.preflight`), so it contains only Valibot schemas and types. No server imports.

```ts
import * as v from "valibot";
import { vPlainDate } from "#lib/time/valibot.ts";

export const RenameMeetingType = v.object({
	id: v.pipe(v.string(), v.uuid()),
	name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)),
});
export type RenameMeetingType = v.InferOutput<typeof RenameMeetingType>;

// Forms: every field arrives as a string; transform it. A form without fields: v.object({}).
export const ScheduleProtocol = v.object({
	typeId: v.pipe(v.string(), v.uuid()),
	date: vPlainDate, // string → Temporal.PlainDate
});
```

## 2. The logic: `src/lib/server/<area>/<action>.ts`

A plain function that takes the transaction, the actor (or the ids it needs) and the validated input. It is easy to test without SvelteKit.

```ts
import { eq } from "drizzle-orm";
import { type AuditActor, type AuditRequest, appendAudit } from "#lib/server/audit/log.ts";
import type { Transaction } from "#lib/server/db/client.ts";
import { meetingType } from "#lib/server/db/schema/index.ts";
import type { RenameMeetingType } from "#lib/remote/meeting-types.schema.ts";

export async function renameMeetingType(
	tx: Transaction,
	input: RenameMeetingType,
	actor: AuditActor,
	request: AuditRequest,
) {
	// db.query first; the builder only for writes and what db.query cannot express.
	const before = await tx.query.meetingType.findFirst({ where: { id: input.id } });
	if (!before) return { ok: false as const };
	await tx.update(meetingType).set({ name: input.name }).where(eq(meetingType.id, input.id));
	// Security-relevant writes record an audit entry in the same transaction.
	await appendAudit(tx, {
		action: "core:meeting-type.renamed",
		actor,
		target: { kind: "meeting-type", id: input.id },
		metadata: { before: before.name, after: input.name },
		request,
	});
	return { ok: true as const };
}
```

## 3. The remote file: `src/lib/remote/<topic>.remote.ts`

Thin: use the wrappers from `#lib/server/remote-functions.ts`. Each takes the schema, the access (`permission`, an optional `resource` for type-scoped permissions, and `write` for commands and forms), and the handler. A function that anyone may call and that reveals or changes nothing needing a permission gives `noPermission: "<why>"` instead of `permission` (an empty reason is refused); prefer a permission whenever one fits, since only a permission shows in the permissions overview and can be denied by plugins. The wrapper validates (SvelteKit does, with the schema), checks the permission with `requirePermission()` before the handler runs (anonymous visitors get the typed error `unauthenticated`, 401; others `forbidden`, 403), and opens one transaction when `write: true`. The handler gets the input and `{ actor, policy, event }`, plus `tx` when it writes; a form's handler also gets `issue`.

```ts
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { raise } from "#lib/server/errors.ts";
import { remoteCommand } from "#lib/server/remote-functions.ts";
import { renameMeetingType } from "#lib/server/meeting-types/rename.ts";
import { RenameMeetingType } from "./meeting-types.schema.ts";

export const rename = remoteCommand(
	RenameMeetingType,
	{
		permission: "core:meeting-type.manage",
		resource: (input) => ({ kind: "type", id: input.id }),
		write: true,
	},
	async (input, { tx, actor, event }) => {
		// The policy's actor is also the audit entry's actor.
		const result = await renameMeetingType(tx, input, actor, auditRequestOf(event));
		// `not-found` is not a code yet: add it to ERROR_STATUS in #lib/errors.ts first.
		if (!result.ok) raise("not-found");
		return result;
	},
);
```

- A query or command without input leaves the schema out: `remoteQuery({ permission }, (_input, context) => …)`.
- A form reports field problems with `invalid(issue.<field>(message))`; every other refusal is a typed error.
- **Typed errors** are thrown with `raise(code)` from `#lib/server/errors.ts`: an `App.Error` with `code` and a message in the request's language. The codes and their messages are in `#lib/errors.ts` (`ERROR_STATUS`, `errorMessages`); a new code adds its status there and its message in `en` and `de`. Input that fails a query's or command's schema becomes `invalid-input` (400) through the `handleError` hook.
- Never use `'unchecked'` instead of a schema, and never call `query`, `command` or `form` from `$app/server` directly. Never perform external effects here; enqueue them through the outbox inside the transaction.
- On the page, give a form its shared schema for the client check: `<Form form={rename.preflight(RenameMeetingType)}>` (or `{...rename.preflight(schema)}`).

## 4. Tests

- **Schema** (in `<topic>.test.ts` or the integration test): valid input, every rejection, every transform.
- **Logic** (`<action>.integration.test.ts`): use `useTestDatabase()` from `tests/helpers/postgres.ts`; cover success, not-found, the audit row (`db.query.auditLog`), and rollback when a later step fails.
- **Remote function** (`src/lib/remote/<topic>.integration.test.ts`): call it with `callRemote(fn, input, { locals, database })` or `submitForm(form, fields, { locals })` from `tests/helpers/remote-functions.ts`. They run the remote function's definition as SvelteKit would (validation, permission, transaction) and throw typed errors as `HttpError`s; a form resolves to `{ result }` or `{ issues }`. Mock `$app/server` with `vi.mock("$app/server", () => import("<path>/tests/helpers/app-server.ts"))`, call `useLocale()`, and start what the function uses: `startPermissions(config)` (after `startDatabase(config)`), or mock `loadPolicy` in a unit test. Cover a caller with the permission, one without (`unauthenticated` 401 / `forbidden` 403), or for `noPermission` an anonymous caller, and invalid input (`invalid-input` 400, or the form's issues).
- **Journey** (e2e, if the UI uses it): the page that calls it, with `@no-js` when it is a form on a page that must work without JavaScript. Shared state (sessions, caches, …) also gets a multi-instance test.

Coverage must stay at 100% (`npm test`).

## 5. Finish

- A new permission? Add its rule and matrix rows (`.claude/rules/permissions.md`).
- New user-visible text? Add messages in `en` and `de` (`add-message`).
- User-visible behaviour? Add a changeset (`add-changeset`).
- Run `npm run verify`.
