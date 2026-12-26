/*
 * The meeting type admin's writes. Each function takes the transaction the caller opened and makes
 * every change of one operation in it: the row, the audit entry, and the cache invalidation that
 * other instances need (the front-matter schemas, the access lists). Nothing here reads the
 * request; the remote functions pass the actor, the audit request and the locale.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
	ACCESS_LEVELS,
	type AccessLevelName,
} from "#lib/meeting-types/values.ts";
import type {
	SaveMeetingTypeSettings,
	SaveRules,
} from "#lib/remote/meeting-types.schema.ts";
import { m } from "#lib/i18n/generated/messages.js";
import {
	type AccessLists,
	auditAccessListsChanged,
	auditMeetingTypeChanged,
} from "../audit/core.ts";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { raise } from "../errors.ts";
import { busIfStarted } from "../bus/index.ts";
import { type CoreHooks, runBefore } from "../hook-points.ts";
import type { Database, Transaction } from "../db/client.ts";
import { formatPlainTime } from "../db/types.ts";
import { meetingType, meetingTypeAccess } from "../db/schema/index.ts";
import { FRONT_MATTER_TOPIC } from "../front-matter/schemas.ts";
import { invalidateTypeAccess } from "../permissions/index.ts";

/** Who changes a meeting type, and from where. */
export type Change = {
	hooks: CoreHooks;
	actor: AuditActor;
	request?: AuditRequest;
};

/** A type's settings as the audit log and the admin read them. */
export type Settings = Omit<SaveMeetingTypeSettings, "id">;

type Row = typeof meetingType.$inferSelect;

/** The settings of a stored type, in the form the audit entries record. */
export function settingsOf(row: Row): Record<string, unknown> {
	return {
		name: row.name,
		shortName: row.shortName,
		anonymousRead: row.anonymousRead,
		indexing: row.indexing,
		recurrence: row.recurrence,
		defaultStartTime: row.defaultStartTime
			? formatPlainTime(row.defaultStartTime)
			: null,
		defaultDuration: row.defaultDuration
			? row.defaultDuration.toString()
			: null,
		agendaStart: row.agendaStart,
		agendaEnd: row.agendaEnd,
		fields: row.fields,
	};
}

/** The name or short name another type already has (the short name ignoring case). */
export async function conflictOf(
	reader: Database | Transaction,
	{ name, shortName }: { name: string; shortName: string },
	except?: string,
): Promise<"name" | "short-name" | undefined> {
	const others = await reader.query.meetingType.findMany({
		columns: { id: true, name: true, shortName: true },
	});
	for (const other of others) {
		if (other.id === except) continue;
		if (other.name === name) return "name";
		if (other.shortName.toLowerCase() === shortName.toLowerCase()) {
			return "short-name";
		}
	}
	return undefined;
}

/** The seeded fields of a new type: a location and a required author (§5.2), labelled in the request's language. */
function seededFields(locale: string) {
	return [
		{
			key: "location",
			kind: "text" as const,
			required: false,
			label: { [locale]: m.meeting_type_seed_location() },
		},
		{
			key: "author",
			kind: "person" as const,
			required: true,
			label: { [locale]: m.meeting_type_seed_author() },
		},
	];
}

async function notify(tx: Transaction): Promise<void> {
	// The compiled front-matter schemas of every instance drop their entries when the commit lands.
	await busIfStarted()?.publish(tx, "cache", FRONT_MATTER_TOPIC);
}

/** Creates a meeting type with the seeded fields. Returns its id. */
export async function createMeetingType(
	tx: Transaction,
	input: { name: string; shortName: string },
	locale: string,
	change: Change,
): Promise<string> {
	const [created] = await tx
		.insert(meetingType)
		.values({
			name: input.name,
			shortName: input.shortName,
			fields: seededFields(locale),
		})
		.returning();
	const row = created!;
	await auditMeetingTypeChanged(tx, {
		action: "created",
		actor: change.actor,
		typeId: row.id,
		after: settingsOf(row),
		request: change.request,
	});
	// A new type is unknown to every instance's cache until the cache drops it.
	await invalidateTypeAccess(tx);
	await notify(tx);
	await change.hooks.run("type.save", { typeId: row.id }, { tx });
	return row.id;
}

/**
 * Replaces a type's settings. Returns false when the type does not exist. The audit entry carries
 * the settings before and after. `type.save` runs before the change (a handler may veto) and as an
 * `after` event in the same transaction; creating a type emits the `after` event only.
 */
export async function updateMeetingType(
	tx: Transaction,
	id: string,
	settings: Settings,
	change: Change,
): Promise<boolean> {
	const before = await tx.query.meetingType.findFirst({ where: { id } });
	if (!before) return false;
	await runBefore(change.hooks, "type.save", { typeId: id });
	if (settings.templateId !== null) {
		const template = await tx.query.pdfTemplate.findFirst({
			columns: { id: true },
			where: { id: settings.templateId },
		});
		if (template === undefined) raise("template-not-found");
	}
	const [after] = await tx
		.update(meetingType)
		.set({
			name: settings.name,
			shortName: settings.shortName,
			anonymousRead: settings.anonymousRead,
			indexing: settings.indexing,
			recurrence: settings.recurrence,
			defaultStartTime: settings.defaultStartTime,
			defaultDuration: settings.defaultDuration,
			agendaStart: settings.agendaStart,
			agendaEnd: settings.agendaEnd,
			fields: settings.fields,
			templateId: settings.templateId,
		})
		.where(eq(meetingType.id, id))
		.returning();
	await auditMeetingTypeChanged(tx, {
		action: "updated",
		actor: change.actor,
		typeId: id,
		before: settingsOf(before),
		after: settingsOf(after!),
		request: change.request,
	});
	await notify(tx);
	await change.hooks.run("type.save", { typeId: id }, { tx });
	if (
		before.indexing !== settings.indexing ||
		before.anonymousRead !== settings.anonymousRead
	) {
		await change.hooks.run(
			"seo.indexing-changed",
			{ scope: "type", id },
			{ tx },
		);
	}
	return true;
}

/**
 * Replaces a type's rules as a whole: the rules as the form sent them, a new rule given its id here.
 * One transaction with the audit entry (the rules before and after). The rules are read by the scheduler, so
 * the protocols are reconciled on its next run; nothing is cached.
 */
export async function replaceRules(
	tx: Transaction,
	id: string,
	rules: SaveRules["rules"],
	change: Change,
): Promise<boolean> {
	const before = await tx.query.meetingType.findFirst({
		columns: { id: true, rules: true },
		where: { id },
	});
	if (!before) return false;
	await runBefore(change.hooks, "type.save", { typeId: id });
	const stored = rules.map((rule) => ({
		...rule,
		id: rule.id === "" ? randomUUID() : rule.id,
	}));
	await tx
		.update(meetingType)
		.set({ rules: stored })
		.where(eq(meetingType.id, id));
	await auditMeetingTypeChanged(tx, {
		action: "updated",
		actor: change.actor,
		typeId: id,
		before: { rules: before.rules },
		after: { rules: stored },
		request: change.request,
	});
	await change.hooks.run("type.save", { typeId: id }, { tx });
	return true;
}

/** The lists of a type as the audit entries and the policy read them. */
function listsOf(
	rows: { level: AccessLevelName; groupName: string }[],
): AccessLists {
	const lists: AccessLists = {
		public: [],
		internal: [],
		editorial: [],
		manage: [],
	};
	for (const row of rows) lists[row.level].push(row.groupName);
	return lists;
}

/** Whether two versions of a type's lists hold the same groups, in any order. */
function sameLists(before: AccessLists, after: AccessLists): boolean {
	return ACCESS_LEVELS.every(
		(level) =>
			before[level].length === after[level].length &&
			before[level].every((group) => after[level].includes(group)),
	);
}

/**
 * Replaces a type's four access lists as a whole, in one transaction, and drops the cached lists on
 * every instance. Returns false when the type does not exist. Duplicate names on one list are kept once.
 * Lists that differ from before emit `type.access-changed`.
 */
export async function replaceAccessLists(
	tx: Transaction,
	id: string,
	lists: Record<AccessLevelName, readonly string[]>,
	change: Change,
): Promise<boolean> {
	const type = await tx.query.meetingType.findFirst({
		columns: { id: true },
		where: { id },
	});
	if (!type) return false;
	const before = listsOf(
		await tx.query.meetingTypeAccess.findMany({
			columns: { level: true, groupName: true },
			where: { typeId: id },
		}),
	);
	await tx.delete(meetingTypeAccess).where(eq(meetingTypeAccess.typeId, id));
	const rows = ACCESS_LEVELS.flatMap((level) =>
		[...new Set(lists[level])].map((groupName) => ({
			typeId: id,
			level,
			groupName,
		})),
	);
	if (rows.length > 0) await tx.insert(meetingTypeAccess).values(rows);
	const after = listsOf(rows);
	await auditAccessListsChanged(tx, {
		actor: change.actor,
		typeId: id,
		before,
		after,
		request: change.request,
	});
	await invalidateTypeAccess(tx);
	if (!sameLists(before, after)) {
		await change.hooks.run("type.access-changed", { typeId: id }, { tx });
	}
	return true;
}

/**
 * Deletes a type. A type with protocols is refused (`"has-protocols"`) and nothing changes; a type
 * that does not exist answers `"not-found"`. Its access lists go with it (cascade).
 */
export async function deleteMeetingType(
	tx: Transaction,
	id: string,
	change: Change,
): Promise<"deleted" | "has-protocols" | "not-found"> {
	const before = await tx.query.meetingType.findFirst({ where: { id } });
	if (!before) return "not-found";
	const protocol = await tx.query.protocol.findFirst({
		columns: { id: true },
		where: { typeId: id },
	});
	if (protocol) return "has-protocols";
	await tx.delete(meetingType).where(eq(meetingType.id, id));
	await auditMeetingTypeChanged(tx, {
		action: "deleted",
		actor: change.actor,
		typeId: id,
		before: settingsOf(before),
		request: change.request,
	});
	await invalidateTypeAccess(tx);
	await notify(tx);
	return "deleted";
}
