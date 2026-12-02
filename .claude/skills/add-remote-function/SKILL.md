---
name: add-remote-function
description: Add a SvelteKit remote function (query, command or form) with its Valibot schema file and tests, following the project's validation, permission, transaction and audit rules.
---

# Add a remote function

Read `.claude/rules/remote-functions.md` first. A remote function is a trio: the schema file, the remote file and its tests, plus a server function holding the logic.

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

// Forms: every field arrives as a string; transform it.
export const ScheduleProtocol = v.object({
	typeId: v.pipe(v.string(), v.uuid()),
	date: vPlainDate, // string → Temporal.PlainDate
});
```

## 2. The logic: `src/lib/server/<area>/<action>.ts`

A plain function that takes the transaction, the actor and the validated input. It is easy to test without SvelteKit.

```ts
import { eq } from "drizzle-orm";
import type { Actor } from "#lib/server/permissions/actor.ts";
import type { Tx } from "#lib/server/db/client.ts";
import { audit } from "#lib/server/audit/audit.ts";
import { meetingType } from "#lib/server/db/schema/index.ts";
import type { RenameMeetingType } from "#lib/remote/meeting-types.schema.ts";

export async function renameMeetingType(tx: Tx, actor: Actor, input: RenameMeetingType) {
	// db.query first; the builder only for writes and what db.query cannot express.
	const before = await tx.query.meetingType.findFirst({ where: { id: input.id } });
	if (!before) return { ok: false as const, reason: "not-found" as const };
	await tx.update(meetingType).set({ name: input.name }).where(eq(meetingType.id, input.id));
	await audit(tx, actor, "meeting_type.rename", { id: input.id, from: before.name, to: input.name });
	return { ok: true as const };
}
```

## 3. The remote file: `src/lib/remote/<topic>.remote.ts`

Thin: validate (by passing the schema), authorise, open one transaction, call the logic.

```ts
import { command, query } from "$app/server";
import { error } from "@sveltejs/kit";
import { requirePermission } from "#lib/server/permissions/require.ts";
import { transaction } from "#lib/server/db/client.ts";
import { renameMeetingType } from "#lib/server/meeting-types/rename.ts";
import { RenameMeetingType } from "./meeting-types.schema.ts";

export const rename = command(RenameMeetingType, async (input) => {
	const actor = await requirePermission("core:meeting-type.manage", { meetingTypeId: input.id });
	const result = await transaction((tx) => renameMeetingType(tx, actor, input));
	if (!result.ok) error(404);
	return result;
});
```

Never use `'unchecked'` instead of a schema. Never perform external effects here; enqueue them through the outbox inside the transaction.

## 4. Tests

- **Schema** (`<topic>.schema.test.ts`, unit): valid input, every rejection, every transform.
- **Logic** (`<action>.integration.test.ts`, integration): use `useTestDatabase()` from `tests/helpers/postgres.ts`; cover success, not-found, the audit row, and rollback when a later step fails.
- **Remote function** (`<topic>.remote.test.ts`): call it through the remote-function test helper with an actor that has the permission and one that does not (403), and with invalid input (400).
- **Journey** (e2e, if the UI uses it): the page that calls it, with `@no-js` when it is a form on a page that must work without JavaScript.

Coverage must stay at 100% (`npm test`).

## 5. Finish

- A new permission? Add its rule and matrix rows (`.claude/rules/permissions.md`).
- New user-visible text? Add messages in `en` and `de` (`add-message`).
- User-visible behaviour? Add a changeset (`add-changeset`).
- Run `npm run verify`.

Note: the permission, transaction, audit and remote-function test helpers named above are part of the server foundation. If one of them does not exist yet in the tree, stop and ask (`.claude/rules/ask-first.md`) instead of inventing a substitute.
