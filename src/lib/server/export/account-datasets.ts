/*
 * What core holds about an account besides its profile, as datasets for the person export (ADR 0075): the groups
 * the identity provider sent, the sessions and the audit entries. They stay out of the instance export and cannot
 * be purged: sessions end by themselves, and the audit log has a lifetime of its own. A session's token is not
 * read at all.
 */
import {
	summarySection,
	type DatasetDefinition,
	type DatasetQuery,
	type DatasetRef,
	type DatasetSubject,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import { instantFromDate } from "#lib/time/interop.ts";
import type { Transaction } from "../db/client.ts";
import { summarizeUserAgent } from "../auth/user-agent.ts";
import { handlersOf, text, uuids, whole } from "./dataset-source.ts";

const GroupsData = v.object({
	/** The names as the provider sent them. */
	groups: v.array(v.string()),
	refreshedAt: v.nullable(v.string()),
});

const SessionData = v.object({
	expiresAt: v.string(),
	ipAddress: v.nullable(v.string()),
	userAgent: v.nullable(v.string()),
});

const AuditData = v.object({
	action: v.string(),
	actorKind: v.string(),
	/** Null in a person export when someone else acted. */
	actorId: v.nullable(v.string()),
	targetKind: v.nullable(v.string()),
	targetId: v.nullable(v.string()),
	/** Null in a person export when the entry is about something else than the person. */
	metadata: v.nullable(v.record(v.string(), v.unknown())),
	ip: v.nullable(v.string()),
	userAgent: v.nullable(v.string()),
});
type AuditValues = v.InferOutput<typeof AuditData>;

/** The user id a query asks for, or nothing it could match: the columns take only UUIDs. */
const isUserId = (owner: DatasetQuery["owner"]) =>
	owner === undefined || uuids([owner.id]).length === 1;

function userGroups(): DatasetDefinition {
	const find = (
		tx: Transaction,
		where: { AND: { id?: string | { gt: string } | { in: string[] } }[] },
		limit?: number,
	) =>
		tx.query.user.findMany({
			columns: { id: true, createdAt: true },
			with: {
				groups: { columns: { name: true }, orderBy: { name: "asc" } },
				groupSync: { columns: { refreshedAt: true } },
			},
			where,
			orderBy: { id: "asc" },
			...(limit === undefined ? {} : { limit }),
		});
	type Row = Awaited<ReturnType<typeof find>>[number];
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: row.groupSync?.refreshedAt ?? instantFromDate(row.createdAt),
		owners: { user: [row.id] },
	});
	return {
		name: "user-groups",
		label: m.dataset_core_user_groups,
		owners: ["user"],
		schemaVersion: 1,
		schema: GroupsData,
		bulkExport: false,
		disclose: whole,
		summarize({ data }, options) {
			const { groups } = data as v.InferOutput<typeof GroupsData>;
			return summarySection(m.person_export_groups({}, options), [
				[m.person_export_group_names({}, options), groups.join(", ")],
			]);
		},
		...handlersOf<Row>({
			page: async (tx, { after, limit, owner }) =>
				isUserId(owner)
					? find(
							tx,
							{
								AND: [
									after === undefined ? {} : { id: { gt: after } },
									owner === undefined ? {} : { id: owner.id },
								],
							},
							limit,
						)
					: [],
			byIds: (tx, ids) => find(tx, { AND: [{ id: { in: uuids(ids) } }] }),
			ref,
			records: async (_tx, rows) =>
				rows.map((row) => ({
					...ref(row),
					data: {
						groups: row.groups.map(({ name }) => name),
						refreshedAt: text(row.groupSync?.refreshedAt ?? null),
					},
				})),
		}),
	};
}

function sessions(): DatasetDefinition {
	const columns = {
		id: true,
		userId: true,
		createdAt: true,
		expiresAt: true,
		ipAddress: true,
		userAgent: true,
	} as const;
	const find = (
		tx: Transaction,
		where: { id?: { gt: string } | { in: string[] }; userId?: string },
		limit?: number,
	) =>
		tx.query.session.findMany({
			columns,
			where,
			orderBy: { id: "asc" },
			...(limit === undefined ? {} : { limit }),
		});
	type Row = Awaited<ReturnType<typeof find>>[number];
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: instantFromDate(row.createdAt),
		owners: { user: [row.userId] },
	});
	return {
		name: "sessions",
		label: m.dataset_core_sessions,
		owners: ["user"],
		schemaVersion: 1,
		schema: SessionData,
		bulkExport: false,
		disclose: whole,
		summarize({ at, data }, options) {
			const { ipAddress, userAgent } = data as v.InferOutput<
				typeof SessionData
			>;
			return summarySection(
				m.person_export_session({ at }, options),
				accessFields(ipAddress, userAgent, options),
			);
		},
		...handlersOf<Row>({
			page: async (tx, { after, limit, owner }) =>
				isUserId(owner)
					? find(
							tx,
							{
								...(after === undefined ? {} : { id: { gt: after } }),
								...(owner === undefined ? {} : { userId: owner.id }),
							},
							limit,
						)
					: [],
			byIds: (tx, ids) => find(tx, { id: { in: uuids(ids) } }),
			ref,
			records: async (_tx, rows) =>
				rows.map((row) => ({
					...ref(row),
					data: {
						expiresAt: instantFromDate(row.expiresAt).toString(),
						ipAddress: row.ipAddress,
						userAgent: row.userAgent,
					},
				})),
		}),
	};
}

/** The address and the browser a request came from, as fields of a summary. */
function accessFields(
	ip: string | null,
	userAgent: string | null,
	options: { locale: string; timeZone: string },
) {
	const known = summarizeUserAgent(userAgent);
	return [
		[m.person_export_ip({}, options), ip],
		[
			m.person_export_browser({}, options),
			known === null ? userAgent : `${known.browser}, ${known.system}`,
		],
	] as const;
}

/** How the audit log names a person of the registry as a target: the plugin that wrote the entry and the id. */
const PEOPLE_TARGET = "builtin:people";
const PERSON_ID = /^P-\d+$/;

/** The accounts and the people an entry belongs to: who acted, and whom it is about. */
function auditOwners(
	entry: Pick<AuditValues, "actorKind" | "actorId" | "targetKind" | "targetId">,
): { user: string[]; person: string[] } {
	const { actorKind, actorId, targetKind, targetId } = entry;
	const user = new Set<string>();
	if (actorKind === "user" && actorId !== null) user.add(actorId);
	if (targetKind === "user" && targetId !== null) user.add(targetId);
	return {
		user: [...user],
		person:
			targetKind === PEOPLE_TARGET &&
			targetId !== null &&
			PERSON_ID.test(targetId)
				? [targetId]
				: [],
	};
}

/** An entry as its subject may see it: their own act without its details, or an act about them without its actor. */
export function disclosedEntry(
	entry: AuditValues,
	subject: DatasetSubject,
): { data: AuditValues; others: number } {
	const actedThemselves =
		entry.actorKind === "user" &&
		entry.actorId !== null &&
		!!subject.user?.includes(entry.actorId);
	const target = auditOwners({ ...entry, actorId: null });
	const aboutThem =
		target.user.some((id) => subject.user?.includes(id)) ||
		target.person.some((id) => subject.person?.includes(id));
	const aboutAnother =
		!aboutThem && target.user.length + target.person.length > 0;
	// A plugin that acted is nobody.
	const byAnother =
		!actedThemselves && entry.actorId !== null && entry.actorKind !== "plugin";
	return {
		data: {
			...entry,
			...(byAnother ? { actorId: null } : {}),
			// The address and the browser belong to whoever acted.
			...(actedThemselves ? {} : { ip: null, userAgent: null }),
			...(aboutAnother ? { targetId: null } : {}),
			...(aboutThem ? {} : { metadata: null }),
		},
		others: Number(byAnother) + Number(aboutAnother),
	};
}

function auditLog(): DatasetDefinition {
	const find = (
		tx: Transaction,
		where: Parameters<Transaction["query"]["auditLog"]["findMany"]>[0] extends
			{ where?: infer W } | undefined
			? W
			: never,
		limit?: number,
	) =>
		tx.query.auditLog.findMany({
			where: where!,
			orderBy: { id: "asc" },
			...(limit === undefined ? {} : { limit }),
		});
	type Row = Awaited<ReturnType<typeof find>>[number];
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: row.at,
		owners: auditOwners(row),
	});
	const ownedBy = (owner: NonNullable<DatasetQuery["owner"]>) =>
		owner.kind === "user"
			? {
					OR: [
						{ actorKind: "user" as const, actorId: owner.id },
						{ targetKind: "user", targetId: owner.id },
					],
				}
			: { targetKind: PEOPLE_TARGET, targetId: owner.id };
	return {
		name: "audit-log",
		label: m.dataset_core_audit_log,
		owners: ["user", "person"],
		schemaVersion: 1,
		schema: AuditData,
		bulkExport: false,
		async disclose({ data }, { subject }) {
			return {
				...disclosedEntry(data as AuditValues, subject),
				internal: 0,
			};
		},
		summarize({ at, data }, options) {
			const entry = data as AuditValues;
			return summarySection(
				m.person_export_audit({ at, action: entry.action }, options),
				[
					[
						m.person_export_target({}, options),
						[entry.targetKind, entry.targetId]
							.filter((part) => part !== null)
							.join(" "),
					],
					...accessFields(entry.ip, entry.userAgent, options),
				],
			);
		},
		...handlersOf<Row>({
			page: (tx, { after, limit, owner }) =>
				find(
					tx,
					{
						AND: [
							after === undefined ? {} : { id: { gt: after } },
							owner === undefined ? {} : ownedBy(owner),
						],
					},
					limit,
				),
			byIds: (tx, ids) => find(tx, { id: { in: uuids(ids) } }),
			ref,
			records: async (_tx, rows) =>
				rows.map((row) => ({
					...ref(row),
					data: {
						action: row.action,
						actorKind: row.actorKind,
						actorId: row.actorId,
						targetKind: row.targetKind,
						targetId: row.targetId,
						metadata: row.metadata,
						ip: row.ip,
						userAgent: row.userAgent,
					},
				})),
		}),
	};
}

/** Core's datasets about an account, besides `core/users`. */
export function accountDatasets(): DatasetDefinition[] {
	return [userGroups(), sessions(), auditLog()];
}
