/*
 * The people registry: every operation of `builtin:people` over its own tables. Each function takes the
 * transaction it runs in (a plugin action's, or one a hook handler opens), writes its audit entry and its
 * `after` events in that transaction, and throws a `PeopleError` before it writes anything when a rule
 * forbids the change, so the caller can roll back to a savepoint and report the code.
 */
import type {
	DirectoryEntry,
	PluginDb,
	ServerContext,
	UserRecord,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	and,
	asc,
	eq,
	ilike,
	inArray,
	isNotNull,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import * as v from "valibot";
import { handleBaseOf, handleCandidates, isHandle } from "./handles.ts";
import {
	handleClaim,
	peopleGroup,
	peopleGroupMember,
	person,
} from "./schema.ts";
import type {
	ArchiveDenial,
	GroupSummary,
	PersonRef,
	PersonSummary,
	Recipient,
} from "./types.ts";

/** Why an operation was refused; the codes name the messages the interface shows. */
export type PeopleErrorCode =
	| "not-found"
	| "handle-taken"
	| "handle-invalid"
	| "user-not-found"
	| "user-linked"
	| "not-linkable"
	| "merge-same"
	| "merge-cycle"
	| "forgotten"
	| "archive-denied"
	| "group-member-unknown"
	| "merged"
	| "export-busy";

export class PeopleError extends Error {
	override name = "PeopleError";
	readonly code: PeopleErrorCode;
	/** For `archive-denied`: the reasons the plugins gave. */
	readonly denials: readonly ArchiveDenial[];

	constructor(code: PeopleErrorCode, denials: readonly ArchiveDenial[] = []) {
		super(code);
		this.code = code;
		this.denials = denials;
	}
}

export type Actor = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};
const SYSTEM: Actor = { kind: "system" };

/** The actor's id as the `created_by` column keeps it. */
function who(actor: Actor): string {
	return actor.id ?? actor.kind;
}

// ---- Hook points -------------------------------------------------------------------------------

const personPayload = v.object({ personId: v.string() });
const groupPayload = v.object({ groupId: v.string() });
const membershipPayload = v.object({
	groupId: v.string(),
	personId: v.string(),
	role: v.optional(v.string()),
});

/** The plugin's own hook points, defined on its context (names without the plugin id). */
export function definePoints(ctx: Pick<ServerContext, "hooks">) {
	const define = <S extends v.GenericSchema>(name: string, schema: S) =>
		ctx.hooks.defineHook(name, schema);
	return {
		created: define(
			"person.created",
			v.object({
				personId: v.string(),
				kind: v.string(),
				userId: v.optional(v.string()),
			}),
		),
		updated: define(
			"person.updated",
			v.object({ personId: v.string(), changed: v.array(v.string()) }),
		),
		archived: define("person.archived", personPayload),
		restored: define("person.restored", personPayload),
		merged: define(
			"person.merged",
			v.object({ fromPersonId: v.string(), intoPersonId: v.string() }),
		),
		forgotten: define("person.forgotten", personPayload),
		groupCreated: define("people-group.created", groupPayload),
		groupChanged: define("people-group.changed", groupPayload),
		groupArchived: define("people-group.archived", groupPayload),
		membershipAdded: define("membership.added", membershipPayload),
		membershipRemoved: define("membership.removed", membershipPayload),
		beforeArchive: define("person.before-archive", personPayload),
		resolveExtra: define("person.resolve-extra", personPayload),
	};
}
export type Points = ReturnType<typeof definePoints>;

export type Deps = {
	ctx: Pick<ServerContext, "hooks" | "audit" | "users" | "logger">;
	points: Points;
	now: () => Temporal.Instant;
};

// ---- Rows and summaries -------------------------------------------------------------------------

const personColumns = {
	id: person.id,
	handle: person.handle,
	displayName: person.displayName,
	kind: person.kind,
	archivedAt: person.archivedAt,
	forgottenAt: person.forgottenAt,
	mergedInto: person.mergedInto,
	reminders: person.reminders,
};

type PersonRow = {
	id: string;
	handle: string | null;
	displayName: string;
	kind: PersonSummary["kind"];
	archivedAt: Temporal.Instant | null;
	forgottenAt: Temporal.Instant | null;
	mergedInto: string | null;
	reminders: boolean;
};

function summaryOf(row: PersonRow): PersonSummary {
	return {
		personId: row.id,
		...(row.handle ? { handle: row.handle } : {}),
		displayName: row.displayName,
		kind: row.kind,
		archived: row.archivedAt !== null,
		forgotten: row.forgottenAt !== null,
		reminders: row.reminders,
	};
}

type GroupRow = typeof peopleGroup.$inferSelect;

function groupSummaryOf(row: GroupRow): GroupSummary {
	return {
		groupId: row.id,
		handle: row.handle,
		displayName: row.displayName,
		...(row.description ? { description: row.description } : {}),
		archived: row.archivedAt !== null,
		reminders: row.reminders,
	};
}

/** The person and, when it was merged, the one it resolves to (the root). */
async function rootRow(
	db: PluginDb,
	id: string,
): Promise<PersonRow | undefined> {
	const [row] = await db
		.select(personColumns)
		.from(person)
		.where(eq(person.id, id));
	if (!row) return undefined;
	if (row.mergedInto === null) return row as PersonRow;
	const [root] = await db
		.select(personColumns)
		.from(person)
		.where(eq(person.id, row.mergedInto));
	return root as PersonRow | undefined;
}

/** A person row that may be edited: it exists and was not merged away. */
async function requireOwn(
	db: PluginDb,
	id: string,
): Promise<typeof person.$inferSelect> {
	const [row] = await db.select().from(person).where(eq(person.id, id));
	if (!row) throw new PeopleError("not-found");
	if (row.mergedInto !== null) throw new PeopleError("merged");
	return row;
}

// ---- Handles ------------------------------------------------------------------------------------

/** Claims the first free handle of the base (`jane`, `jane-2`, …) for the owner; returns it. */
async function claimFree(
	db: PluginDb,
	base: string,
	owner: { kind: "person" | "group"; id: string },
): Promise<string> {
	for (const candidate of handleCandidates(base)) {
		const claimed = await db
			.insert(handleClaim)
			.values({ handle: candidate, ownerKind: owner.kind, ownerId: owner.id })
			.onConflictDoNothing()
			.returning({ handle: handleClaim.handle });
		if (claimed.length > 0) return candidate;
	}
	throw new PeopleError("handle-taken");
}

/** Claims exactly this handle, or says why not. */
async function claimExact(
	db: PluginDb,
	handle: string,
	owner: { kind: "person" | "group"; id: string },
): Promise<string> {
	const lower = handle.toLowerCase();
	if (!isHandle(lower)) throw new PeopleError("handle-invalid");
	const claimed = await db
		.insert(handleClaim)
		.values({ handle: lower, ownerKind: owner.kind, ownerId: owner.id })
		.onConflictDoNothing()
		.returning({ handle: handleClaim.handle });
	if (claimed.length === 0) throw new PeopleError("handle-taken");
	return lower;
}

// ---- The service ----------------------------------------------------------------------------------

export function createPeopleService(deps: Deps) {
	const { ctx, points, now } = deps;

	const emit = (
		tx: PluginDb,
		point: unknown,
		payload: Record<string, unknown>,
	) =>
		ctx.hooks.run(
			point as never,
			payload as never,
			{ tx } as never,
		) as Promise<unknown>;

	const audit = (
		tx: PluginDb,
		actor: Actor,
		action: string,
		subject: string,
		data: Record<string, unknown> = {},
	) =>
		ctx.audit.write(tx, {
			action,
			subject,
			data,
			actor,
		});

	/** Inserts a person; ids come from the plugin's sequence. */
	async function insertPerson(
		tx: PluginDb,
		values: Omit<typeof person.$inferInsert, "id" | "handle">,
		handle: { exact: string } | { base: string } | undefined,
	): Promise<typeof person.$inferSelect | undefined> {
		// The id comes first so the handle claim can name its owner.
		// raw-sql: the id is needed before the insert, to name the owner of the handle claim.
		const [{ id }] = (await tx.execute(
			sql`SELECT 'P-' || nextval('plugin_builtin_people.person_seq') AS id`, // raw-sql: the next `P-<n>` of the plugin's own sequence.
		)) as unknown as [{ id: string }];
		let claimed: string | undefined;
		if (handle && "exact" in handle) {
			claimed = await claimExact(tx, handle.exact, { kind: "person", id });
		} else if (handle) {
			claimed = await claimFree(tx, handle.base, { kind: "person", id });
		}
		const [row] = await tx
			.insert(person)
			.values({ ...values, id, handle: claimed ?? null })
			.onConflictDoNothing()
			.returning();
		if (!row && claimed) {
			// A concurrent insert for the same account won; give the handle back.
			await tx.delete(handleClaim).where(eq(handleClaim.handle, claimed));
		}
		return row;
	}

	// -- Accounts ---------------------------------------------------------------------------------

	/** `user.created`: one member per account, however often and wherever the event is delivered. */
	async function memberForUser(
		tx: PluginDb,
		user: {
			userId: string;
			username?: string | undefined;
			name: string;
			email: string;
			locale: string;
		},
	): Promise<PersonRef | undefined> {
		const [existing] = await tx
			.select({ id: person.id })
			.from(person)
			.where(eq(person.userId, user.userId));
		if (existing) return undefined;
		const row = await insertPerson(
			tx,
			{
				displayName: user.name,
				kind: "member",
				userId: user.userId,
				email: user.email,
				locale: user.locale,
				createdBy: "system",
			},
			{ base: handleBaseOf(user) },
		);
		if (!row) return undefined;
		await audit(tx, SYSTEM, "person.created", row.id, {
			kind: "member",
			userId: user.userId,
		});
		await emit(tx, points.created, {
			personId: row.id,
			kind: "member",
			userId: user.userId,
		});
		return { personId: row.id };
	}

	/** `user.updated`: refreshes the fields of a member that an admin did not edit by hand. */
	async function refreshFromUser(
		tx: PluginDb,
		userId: string,
		changed: readonly ("name" | "email" | "locale" | "username")[],
	): Promise<void> {
		const [row] = await tx
			.select()
			.from(person)
			.where(eq(person.userId, userId));
		if (!row || row.forgottenAt) return;
		const account = await ctx.users.get(userId);
		if (!account) return;
		const patch: Partial<typeof person.$inferInsert> = {};
		const fields: string[] = [];
		const take = (
			key: "name" | "email" | "locale",
			column: "displayName" | "email" | "locale",
			value: string,
		) => {
			if (!changed.includes(key) || row.detached.includes(column)) return;
			if (row[column] === value) return;
			patch[column] = value;
			fields.push(column);
		};
		take("name", "displayName", account.name);
		take("email", "email", account.email);
		take("locale", "locale", account.locale);
		if (fields.length === 0) return;
		await tx.update(person).set(patch).where(eq(person.id, row.id));
		await audit(tx, SYSTEM, "person.updated", row.id, { changed: fields });
		await emit(tx, points.updated, { personId: row.id, changed: fields });
	}

	/** `user.deleted`: archives the member and clears nothing else. */
	async function archiveForUser(tx: PluginDb, userId: string): Promise<void> {
		const [row] = await tx
			.select()
			.from(person)
			.where(eq(person.userId, userId));
		if (!row || row.archivedAt) return;
		await tx
			.update(person)
			.set({ archivedAt: now() })
			.where(eq(person.id, row.id));
		await audit(tx, SYSTEM, "person.archived", row.id, { userDeleted: true });
		await emit(tx, points.archived, { personId: row.id });
	}

	/** One page of the backfill: members for the accounts after `after`; returns the next cursor. */
	async function backfillPage(
		tx: PluginDb,
		after: string | undefined,
		limit: number,
	): Promise<{ next: string | undefined; created: number }> {
		const users = await ctx.users.list({
			...(after !== undefined ? { after } : {}),
			limit,
		});
		let created = 0;
		for (const user of users) {
			const done = await memberForUser(tx, {
				userId: user.id,
				username: user.username,
				name: user.name,
				email: user.email,
				locale: user.locale,
			});
			if (done) created += 1;
		}
		return {
			next: users.length === limit ? users[users.length - 1]!.id : undefined,
			created,
		};
	}

	// -- People -----------------------------------------------------------------------------------

	type CreateInput = {
		displayName: string;
		kind: "guest" | "contact";
		handle?: string;
		email?: string;
		locale?: string;
		note?: string;
		reminders?: boolean;
	};

	/** People whose display name equals `name` (case-insensitive), to show the "same person?" hint. */
	async function namedLike(db: PluginDb, name: string) {
		const rows = await db
			.select({
				...personColumns,
				note: person.note,
				createdAt: person.createdAt,
			})
			.from(person)
			.where(
				and(
					isNull(person.mergedInto),
					ilike(person.displayName, escapeLike(name.trim())),
				),
			)
			.orderBy(asc(person.id));
		return rows.map((row) => ({
			...summaryOf(row as PersonRow),
			note: row.note ?? undefined,
		}));
	}

	async function createPerson(
		tx: PluginDb,
		input: CreateInput,
		actor: Actor,
	): Promise<PersonRef> {
		const row = await insertPerson(
			tx,
			{
				displayName: input.displayName.trim(),
				kind: input.kind,
				email: input.email ?? null,
				locale: input.locale ?? null,
				note: input.note ?? null,
				reminders: input.reminders ?? true,
				createdBy: who(actor),
			},
			input.handle !== undefined ? { exact: input.handle } : undefined,
		);
		// Only an account conflict can leave no row, and a guest has no account.
		const created = row!;
		await audit(tx, actor, "person.created", created.id, {
			kind: input.kind,
			handle: created.handle,
		});
		await emit(tx, points.created, { personId: created.id, kind: input.kind });
		return { personId: created.id };
	}

	/**
	 * Creates the member of an account from a list (the CSV import). Fields that differ from the account's
	 * count as edited by hand, so the account no longer changes them.
	 */
	async function createMember(
		tx: PluginDb,
		account: UserRecord,
		input: Omit<CreateInput, "kind" | "email">,
		actor: Actor,
	): Promise<PersonRef> {
		const { displayName } = input;
		const locale = input.locale ?? account.locale;
		const row = await insertPerson(
			tx,
			{
				displayName,
				kind: "member",
				userId: account.id,
				email: account.email,
				locale,
				note: input.note ?? null,
				reminders: input.reminders ?? true,
				detached: [
					...(displayName === account.name ? [] : ["displayName"]),
					...(locale === account.locale ? [] : ["locale"]),
				],
				createdBy: who(actor),
			},
			input.handle !== undefined
				? { exact: input.handle }
				: { base: handleBaseOf(account) },
		);
		// The account got its member from a sign-in in the meantime.
		if (!row) throw new PeopleError("user-linked");
		await audit(tx, actor, "person.created", row.id, {
			kind: "member",
			userId: account.id,
		});
		await emit(tx, points.created, {
			personId: row.id,
			kind: "member",
			userId: account.id,
		});
		return { personId: row.id };
	}

	type PersonPatch = {
		displayName?: string;
		email?: string | null;
		locale?: string | null;
		note?: string | null;
		reminders?: boolean;
	};

	async function updatePerson(
		tx: PluginDb,
		personId: string,
		patch: PersonPatch,
		actor: Actor,
	): Promise<void> {
		const row = await requireOwn(tx, personId);
		if (row.forgottenAt) throw new PeopleError("forgotten");
		const changed = (Object.keys(patch) as (keyof PersonPatch)[]).filter(
			(key) => patch[key] !== undefined && patch[key] !== row[key],
		);
		if (changed.length === 0) return;
		const values: Partial<typeof person.$inferInsert> = {};
		for (const key of changed)
			(values as Record<string, unknown>)[key] = patch[key];
		const detach = (["displayName", "email", "locale"] as const).filter(
			(key) => changed.includes(key) && !row.detached.includes(key),
		);
		if (row.kind === "member" && detach.length > 0) {
			values.detached = [...row.detached, ...detach];
		}
		await tx.update(person).set(values).where(eq(person.id, row.id));
		await audit(tx, actor, "person.updated", row.id, {
			before: Object.fromEntries(changed.map((key) => [key, row[key]])),
			after: Object.fromEntries(changed.map((key) => [key, patch[key]])),
		});
		await emit(tx, points.updated, { personId: row.id, changed });
	}

	/**
	 * Archives a person. The plugins' `person.before-archive` handlers may deny with reasons; the
	 * archive then needs `overrideReason`, which the audit entry records with the denials.
	 */
	async function archivePerson(
		tx: PluginDb,
		personId: string,
		options: { overrideReason?: string },
		actor: Actor,
	): Promise<void> {
		const row = await requireOwn(tx, personId);
		if (row.archivedAt) return;
		// A collect point always answers with a list (empty without handlers).
		const denials = (await ctx.hooks.run(
			points.beforeArchive as never,
			{
				personId: row.id,
			} as never,
		)) as unknown as ArchiveDenial[];
		if (denials.length > 0 && !options.overrideReason?.trim()) {
			throw new PeopleError("archive-denied", denials);
		}
		await tx
			.update(person)
			.set({ archivedAt: now() })
			.where(eq(person.id, row.id));
		await audit(tx, actor, "person.archived", row.id, {
			...(denials.length > 0
				? {
						overridden: true,
						overrideReason: options.overrideReason!.trim(),
						denials: denials.map((denial) => denial.reason.key),
					}
				: {}),
		});
		await emit(tx, points.archived, { personId: row.id });
	}

	async function restorePerson(tx: PluginDb, personId: string, actor: Actor) {
		const row = await requireOwn(tx, personId);
		if (!row.archivedAt) return;
		await tx
			.update(person)
			.set({ archivedAt: null })
			.where(eq(person.id, row.id));
		await audit(tx, actor, "person.restored", row.id);
		await emit(tx, points.restored, { personId: row.id });
	}

	/**
	 * Merges `fromId` into `intoId` (resolved to its root): the one merged away resolves to the root
	 * from then on, and everyone who was merged into it moves to the root, so a chain never grows.
	 */
	async function mergePeople(
		tx: PluginDb,
		fromId: string,
		intoId: string,
		actor: Actor,
	): Promise<PersonRef> {
		if (fromId === intoId) throw new PeopleError("merge-same");
		// Both rows are locked in id order, so two merges in opposite directions take turns.
		const locked = await tx
			.select({ id: person.id, mergedInto: person.mergedInto })
			.from(person)
			.where(inArray(person.id, [fromId, intoId]))
			.orderBy(asc(person.id))
			.for("update");
		const from = locked.find((row) => row.id === fromId);
		const into = locked.find((row) => row.id === intoId);
		if (!from || !into) throw new PeopleError("not-found");
		if (from.mergedInto !== null) throw new PeopleError("merged");
		const rootId = into.mergedInto ?? into.id;
		if (rootId === from.id) throw new PeopleError("merge-cycle");
		const [source] = await tx
			.select()
			.from(person)
			.where(eq(person.id, fromId));
		if (source!.forgottenAt) throw new PeopleError("forgotten");
		await tx
			.update(person)
			.set({ mergedInto: rootId })
			.where(or(eq(person.id, fromId), eq(person.mergedInto, fromId)));
		await audit(tx, actor, "person.merged", fromId, { into: rootId });
		await emit(tx, points.merged, {
			fromPersonId: fromId,
			intoPersonId: rootId,
		});
		return { personId: rootId };
	}

	/** Links a guest or contact to an account; the id and the history stay. */
	async function linkToAccount(
		tx: PluginDb,
		personId: string,
		userId: string,
		actor: Actor,
	): Promise<void> {
		const row = await requireOwn(tx, personId);
		if (row.kind === "member" || row.userId !== null) {
			throw new PeopleError("not-linkable");
		}
		if (row.forgottenAt) throw new PeopleError("forgotten");
		const account = await ctx.users.get(userId);
		if (!account) throw new PeopleError("user-not-found");
		const [taken] = await tx
			.select({ id: person.id })
			.from(person)
			.where(eq(person.userId, userId));
		if (taken) throw new PeopleError("user-linked");
		await tx
			.update(person)
			.set({ kind: "member", userId })
			.where(eq(person.id, row.id));
		await audit(tx, actor, "person.linked", row.id, { userId, kind: row.kind });
		await emit(tx, points.updated, {
			personId: row.id,
			changed: ["kind", "userId"],
		});
	}

	/**
	 * Data protection: clears the note, the email and the locale and replaces the name with the id
	 * (the interface shows a placeholder for a forgotten person). Published text is not touched (Q21).
	 */
	async function forgetPerson(
		tx: PluginDb,
		personId: string,
		actor: Actor,
	): Promise<void> {
		const row = await requireOwn(tx, personId);
		if (row.forgottenAt) return;
		await tx
			.update(person)
			.set({
				note: null,
				email: null,
				locale: null,
				displayName: row.id,
				forgottenAt: now(),
			})
			.where(eq(person.id, row.id));
		await audit(tx, actor, "person.forgotten", row.id, {
			before: {
				displayName: row.displayName,
				email: row.email,
				locale: row.locale,
				note: row.note,
			},
		});
		await emit(tx, points.forgotten, { personId: row.id });
	}

	/**
	 * Forgets people for a retention run: only the archived ones, and guests without a handle, which nothing but a
	 * protocol's own entry can name. Anyone else, a merged and a forgotten person is skipped. The records merged into
	 * a person hold the same person's data, so they are cleared as well.
	 */
	async function forgetUnused(
		tx: PluginDb,
		ids: readonly string[],
		actor: Actor,
	): Promise<string[]> {
		const rows = await tx
			.select()
			.from(person)
			.where(
				and(
					inArray(person.id, [...ids]),
					isNull(person.mergedInto),
					isNull(person.forgottenAt),
					or(
						isNotNull(person.archivedAt),
						and(eq(person.kind, "guest"), isNull(person.handle)),
					),
				),
			)
			.orderBy(asc(person.id))
			.for("update");
		for (const row of rows) {
			await forgetPerson(tx, row.id, actor);
			await tx
				.update(person)
				.set({
					note: null,
					email: null,
					locale: null,
					displayName: sql`${person.id}`, // raw-sql: each merged record gets its own id as its name, as a forgotten person does.
					forgottenAt: now(),
				})
				.where(and(eq(person.mergedInto, row.id), isNull(person.forgottenAt)));
		}
		return rows.map((row) => row.id);
	}

	// -- Groups -------------------------------------------------------------------------------------

	async function requireGroup(
		db: PluginDb,
		groupId: string,
	): Promise<GroupRow> {
		const [row] = await db
			.select()
			.from(peopleGroup)
			.where(eq(peopleGroup.id, groupId));
		if (!row) throw new PeopleError("not-found");
		return row;
	}

	async function createGroup(
		tx: PluginDb,
		input: {
			handle: string;
			displayName: string;
			description?: string;
			reminders?: boolean;
		},
		actor: Actor,
	): Promise<{ groupId: string }> {
		// raw-sql: the id is needed before the insert, to name the owner of the handle claim.
		const [{ id }] = (await tx.execute(
			sql`SELECT uuidv7()::text AS id`, // raw-sql: the group id is needed before the insert, to name the owner of the handle claim.
		)) as unknown as [{ id: string }];
		const handle = await claimExact(tx, input.handle, { kind: "group", id });
		await tx.insert(peopleGroup).values({
			id,
			handle,
			displayName: input.displayName.trim(),
			description: input.description ?? null,
			reminders: input.reminders ?? true,
			createdBy: who(actor),
		});
		await audit(tx, actor, "group.created", id, { handle });
		await emit(tx, points.groupCreated, { groupId: id });
		return { groupId: id };
	}

	async function updateGroup(
		tx: PluginDb,
		groupId: string,
		patch: {
			displayName?: string;
			description?: string | null;
			reminders?: boolean;
		},
		actor: Actor,
	): Promise<void> {
		const row = await requireGroup(tx, groupId);
		const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(
			(key) => patch[key] !== undefined && patch[key] !== row[key],
		);
		if (changed.length === 0) return;
		await tx
			.update(peopleGroup)
			.set(Object.fromEntries(changed.map((key) => [key, patch[key]])))
			.where(eq(peopleGroup.id, groupId));
		await audit(tx, actor, "group.changed", groupId, {
			before: Object.fromEntries(changed.map((key) => [key, row[key]])),
			after: Object.fromEntries(changed.map((key) => [key, patch[key]])),
		});
		await emit(tx, points.groupChanged, { groupId });
	}

	async function setGroupArchived(
		tx: PluginDb,
		groupId: string,
		archived: boolean,
		actor: Actor,
	): Promise<void> {
		const row = await requireGroup(tx, groupId);
		if ((row.archivedAt !== null) === archived) return;
		await tx
			.update(peopleGroup)
			.set({ archivedAt: archived ? now() : null })
			.where(eq(peopleGroup.id, groupId));
		await audit(
			tx,
			actor,
			archived ? "group.archived" : "group.restored",
			groupId,
		);
		await emit(tx, archived ? points.groupArchived : points.groupChanged, {
			groupId,
		});
	}

	/**
	 * Replaces the members of a group, in the given order (the position), and emits the membership
	 * events for the people who joined or left. Members are stored under their root person.
	 */
	async function setMembers(
		tx: PluginDb,
		groupId: string,
		members: readonly {
			personId: string;
			role?: string | undefined;
			weight?: number | undefined;
		}[],
		actor: Actor,
	): Promise<void> {
		await requireGroup(tx, groupId);
		// The members are replaced as a whole, so two writers of one group take turns.
		await tx
			.select({ id: peopleGroup.id })
			.from(peopleGroup)
			.where(eq(peopleGroup.id, groupId))
			.for("update");
		const wanted = new Map<
			string,
			{ role: string | undefined; weight: number | undefined }
		>();
		for (const member of members) {
			const root = await rootRow(tx, member.personId);
			if (!root) throw new PeopleError("group-member-unknown");
			wanted.set(root.id, {
				role: member.role?.trim() || undefined,
				weight: member.weight === 1 ? undefined : member.weight,
			});
		}
		const current = await tx
			.select()
			.from(peopleGroupMember)
			.where(eq(peopleGroupMember.groupId, groupId));
		const wantedIds = [...wanted.keys()];
		const removed = current.filter((row) => !wanted.has(row.personId));
		if (removed.length > 0) {
			await tx.delete(peopleGroupMember).where(
				and(
					eq(peopleGroupMember.groupId, groupId),
					inArray(
						peopleGroupMember.personId,
						removed.map((row) => row.personId),
					),
				),
			);
		}
		let position = 0;
		for (const [personId, { role, weight }] of wanted) {
			const values = { role: role ?? null, weight: weight ?? null, position };
			await tx
				.insert(peopleGroupMember)
				.values({ groupId, personId, ...values })
				.onConflictDoUpdate({
					target: [peopleGroupMember.groupId, peopleGroupMember.personId],
					set: values,
				});
			position += 1;
		}
		const before = new Map(current.map((row) => [row.personId, row]));
		for (const row of removed) {
			await emit(tx, points.membershipRemoved, {
				groupId,
				personId: row.personId,
				...(row.role ? { role: row.role } : {}),
			});
		}
		for (const [personId, { role }] of wanted) {
			if (!before.has(personId)) {
				await emit(tx, points.membershipAdded, {
					groupId,
					personId,
					...(role ? { role } : {}),
				});
			}
		}
		// The audit keeps the role (or nothing) per member, and the weights that are not 1 apart.
		const weightsOf = (
			entries: Iterable<[string, { weight: number | null | undefined }]>,
		) =>
			Object.fromEntries(
				[...entries].flatMap(([id, entry]) =>
					entry.weight == null ? [] : [[id, entry.weight]],
				),
			);
		await audit(tx, actor, "group.members-set", groupId, {
			before: Object.fromEntries(
				[...before].map(([id, row]) => [id, row.role ?? undefined]),
			),
			after: Object.fromEntries(
				[...wanted].map(([id, entry]) => [id, entry.role]),
			),
			weightsBefore: weightsOf(before),
			weightsAfter: weightsOf(wanted),
			count: wantedIds.length,
		});
	}

	// -- Reading ------------------------------------------------------------------------------------

	async function getPerson(db: PluginDb, ref: PersonRef) {
		const root = await rootRow(db, ref.personId);
		return root ? summaryOf(root) : undefined;
	}

	async function resolveHandle(db: PluginDb, handle: string) {
		const lower = handle.toLowerCase();
		const [claim] = await db
			.select()
			.from(handleClaim)
			.where(eq(handleClaim.handle, lower));
		if (!claim) return undefined;
		if (claim.ownerKind === "group") {
			const [group] = await db
				.select()
				.from(peopleGroup)
				.where(eq(peopleGroup.id, claim.ownerId));
			return group
				? { type: "people-group" as const, ...groupSummaryOf(group) }
				: undefined;
		}
		const root = await rootRow(db, claim.ownerId);
		return root ? { type: "person" as const, ...summaryOf(root) } : undefined;
	}

	async function listPeople(
		db: PluginDb,
		options: {
			query?: string;
			kinds?: readonly PersonSummary["kind"][];
			includeArchived?: boolean;
			groupId?: string;
			limit?: number;
		} = {},
	): Promise<PersonSummary[]> {
		const conditions = [isNull(person.mergedInto)];
		if (!options.includeArchived) conditions.push(isNull(person.archivedAt));
		if (options.kinds && options.kinds.length > 0) {
			conditions.push(inArray(person.kind, [...options.kinds]));
		}
		if (options.query?.trim()) {
			const pattern = `%${escapeLike(options.query.trim())}%`;
			conditions.push(
				or(ilike(person.displayName, pattern), ilike(person.handle, pattern))!,
			);
		}
		if (options.groupId) {
			conditions.push(
				inArray(
					person.id,
					db
						.select({ id: peopleGroupMember.personId })
						.from(peopleGroupMember)
						.where(eq(peopleGroupMember.groupId, options.groupId)),
				),
			);
		}
		const rows = await db
			.select(personColumns)
			.from(person)
			.where(and(...conditions))
			.orderBy(asc(person.displayName), asc(person.id))
			.limit(options.limit ?? 200);
		return rows.map((row) => summaryOf(row as PersonRow));
	}

	/** The active members of a group (merge-resolved, deduplicated), optionally with one role. */
	async function membersOf(
		db: PluginDb,
		groupId: string,
		options: { role?: string } = {},
	): Promise<PersonRef[]> {
		const rows = await db
			.select({
				id: person.id,
				mergedInto: person.mergedInto,
				archivedAt: person.archivedAt,
			})
			.from(peopleGroupMember)
			.innerJoin(person, eq(person.id, peopleGroupMember.personId))
			.where(
				and(
					eq(peopleGroupMember.groupId, groupId),
					options.role !== undefined
						? eq(peopleGroupMember.role, options.role)
						: undefined,
				),
			)
			.orderBy(asc(peopleGroupMember.position), asc(person.id));
		return activeRoots(
			db,
			rows.map((row) => row.mergedInto ?? row.id),
		);
	}

	/**
	 * The vote weight of each active member of a group (merge-resolved): the membership's weight, 1 without
	 * one. A person who is a member under two merged identities keeps the first membership's weight.
	 */
	async function memberWeights(
		db: PluginDb,
		groupId: string,
	): Promise<{ personId: string; weight: number }[]> {
		const rows = await db
			.select({
				id: person.id,
				mergedInto: person.mergedInto,
				weight: peopleGroupMember.weight,
			})
			.from(peopleGroupMember)
			.innerJoin(person, eq(person.id, peopleGroupMember.personId))
			.where(eq(peopleGroupMember.groupId, groupId))
			.orderBy(asc(peopleGroupMember.position), asc(person.id));
		const weights = new Map<string, number>();
		for (const row of rows) {
			const root = row.mergedInto ?? row.id;
			if (!weights.has(root)) weights.set(root, row.weight ?? 1);
		}
		const active = await activeRoots(db, [...weights.keys()]);
		return active.map(({ personId }) => ({
			personId,
			weight: weights.get(personId)!,
		}));
	}

	/** The distinct, active people among these root ids, in first-seen order. */
	async function activeRoots(
		db: PluginDb,
		ids: readonly string[],
	): Promise<PersonRef[]> {
		const distinct = [...new Set(ids)];
		if (distinct.length === 0) return [];
		const active = await db
			.select({ id: person.id })
			.from(person)
			.where(and(inArray(person.id, distinct), isNull(person.archivedAt)));
		const keep = new Set(active.map((row) => row.id));
		return distinct
			.filter((id) => keep.has(id))
			.map((personId) => ({ personId }));
	}

	/** People and the members of groups behind these handles, deduplicated by root. */
	async function expand(
		db: PluginDb,
		handles: readonly string[],
	): Promise<PersonRef[]> {
		const roots: string[] = [];
		for (const handle of handles) {
			const found = await resolveHandle(db, handle.replace(/^@/, ""));
			if (!found) continue;
			if (found.type === "person") {
				roots.push(found.personId);
			} else if (!found.archived) {
				roots.push(
					...(await membersOf(db, found.groupId)).map((ref) => ref.personId),
				);
			}
		}
		return activeRoots(db, roots);
	}

	/** Addresses of people: the account's for a member, the stored one otherwise. */
	async function recipientsOf(
		db: PluginDb,
		refs: readonly PersonRef[],
		fallbackLocale: string,
	): Promise<{ recipients: Recipient[]; omitted: PersonRef[] }> {
		const recipients: Recipient[] = [];
		const omitted: PersonRef[] = [];
		const seen = new Set<string>();
		for (const ref of refs) {
			const root = await rootRow(db, ref.personId);
			if (!root || root.archivedAt || seen.has(root.id)) continue;
			seen.add(root.id);
			const [row] = await db
				.select()
				.from(person)
				.where(eq(person.id, root.id));
			const account = row!.userId
				? await ctx.users.get(row!.userId)
				: undefined;
			const email = account?.email ?? row!.email ?? undefined;
			if (!email) {
				omitted.push({ personId: root.id });
				continue;
			}
			recipients.push({
				personId: root.id,
				...(row!.userId ? { userId: row!.userId } : {}),
				email,
				locale: account?.locale ?? row!.locale ?? fallbackLocale,
			});
		}
		return { recipients, omitted };
	}

	async function userIdOf(
		db: PluginDb,
		personId: string,
	): Promise<string | undefined> {
		const root = await rootRow(db, personId);
		if (!root) return undefined;
		const [row] = await db
			.select({ userId: person.userId })
			.from(person)
			.where(eq(person.id, root.id));
		return row!.userId ?? undefined;
	}

	async function personOfUser(
		db: PluginDb,
		userId: string,
	): Promise<PersonRef | undefined> {
		const [row] = await db
			.select({ id: person.id, mergedInto: person.mergedInto })
			.from(person)
			.where(eq(person.userId, userId));
		return row ? { personId: row.mergedInto ?? row.id } : undefined;
	}

	/**
	 * The directory the lint checks mentions against: every person with a handle (merged people left
	 * out) and every people group, archived ones flagged. The handles are the names mentions use.
	 */
	async function directory(db: PluginDb): Promise<DirectoryEntry[]> {
		const people = await db
			.select({ handle: person.handle, archivedAt: person.archivedAt })
			.from(person)
			.where(and(isNull(person.mergedInto), isNotNull(person.handle)))
			.orderBy(asc(person.handle));
		const groups = await db
			.select({
				handle: peopleGroup.handle,
				archivedAt: peopleGroup.archivedAt,
			})
			.from(peopleGroup)
			.orderBy(asc(peopleGroup.handle));
		return [...people, ...groups].map((row) => ({
			name: row.handle!,
			archived: row.archivedAt !== null,
		}));
	}

	async function getGroup(db: PluginDb, groupId: string) {
		const [row] = await db
			.select()
			.from(peopleGroup)
			.where(eq(peopleGroup.id, groupId));
		return row ? groupSummaryOf(row) : undefined;
	}

	async function listGroups(
		db: PluginDb,
		options: { includeArchived?: boolean } = {},
	) {
		const rows = await db
			.select()
			.from(peopleGroup)
			.where(
				options.includeArchived ? undefined : isNull(peopleGroup.archivedAt),
			)
			.orderBy(asc(peopleGroup.displayName), asc(peopleGroup.id));
		return rows.map(groupSummaryOf);
	}

	return {
		memberForUser,
		refreshFromUser,
		archiveForUser,
		backfillPage,
		namedLike,
		createPerson,
		createMember,
		updatePerson,
		archivePerson,
		restorePerson,
		mergePeople,
		linkToAccount,
		forgetPerson,
		forgetUnused,
		createGroup,
		updateGroup,
		setGroupArchived,
		setMembers,
		getPerson,
		resolveHandle,
		listPeople,
		directory,
		membersOf,
		memberWeights,
		expand,
		recipientsOf,
		userIdOf,
		personOfUser,
		listGroups,
		getGroup,
		requireGroup,
	};
}

export type PeopleService = ReturnType<typeof createPeopleService>;

/** Escapes the characters `LIKE` treats as wildcards. */
export function escapeLike(text: string): string {
	return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}
