/*
 * Core's own data as datasets (ADR 0072, ADR 0073): meeting types, protocols (their metadata; the text is in
 * the protocol folders), accounts, PDF templates and settings, and the stored files that nothing links any more
 * (only for retention, ADR 0074). They run through the same runner as the plugins' datasets, on core's connection. A core dataset may name no owner kind, because settings and
 * templates belong to nobody and an account is not a person of the people plugin.
 *
 * Nothing here returns a secret: sessions, tokens and keys are not read at all, and a secret plugin setting is
 * only named as set.
 */
import type {
	DatasetActor,
	DatasetDefinition,
	DatasetQuery,
	DatasetRecord,
	DatasetRef,
	PluginManifest,
} from "@tingbok/plugin-sdk";
import {
	secretsSet,
	settingsFields,
	type Values,
	withoutSecrets,
} from "@tingbok/plugin-sdk/runtime";
import type { RegisteredDataset } from "@tingbok/plugin-sdk/runtime/server";
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import { instantFromDate } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { AuditActor } from "../audit/log.ts";
import type { Transaction } from "../db/client.ts";
import { markStoredFileDeleting } from "../storage/stored-file.ts";
import { PROTOCOL_STATUSES } from "../db/schema/protocol.ts";
import { uuidv7Instant } from "../db/uuid.ts";
import { dateTextOf } from "../protocols/list.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The stored values of a plugin's settings, without its secrets. */
const PluginValues = v.object({
	/** Null when the plugin is not part of the build: only its schema says which values are secret. */
	values: v.nullable(v.record(v.string(), v.unknown())),
	/** The paths of the secret settings that hold a value. */
	secretsSet: v.array(v.string()),
});

const Attachment = v.object({
	name: v.string(),
	access: v.picklist(["public", "internal"]),
	mime: v.string(),
	size: v.number(),
	sha256: v.string(),
	uploadedBy: v.nullable(v.string()),
	createdAt: v.string(),
});

const MeetingTypeData = v.object({
	name: v.string(),
	shortName: v.string(),
	anonymousRead: v.boolean(),
	indexing: v.string(),
	recurrence: v.unknown(),
	defaultStartTime: v.nullable(v.string()),
	defaultDuration: v.nullable(v.string()),
	agendaStart: v.array(v.unknown()),
	agendaEnd: v.array(v.unknown()),
	fields: v.array(v.unknown()),
	rules: v.unknown(),
	templateId: v.nullable(v.string()),
	/** The identity provider's group names on each access list. */
	access: v.object({
		public: v.array(v.string()),
		internal: v.array(v.string()),
		editorial: v.array(v.string()),
		manage: v.array(v.string()),
	}),
	pluginSettings: v.record(v.string(), PluginValues),
});

const ProtocolData = v.object({
	slug: v.string(),
	typeId: v.string(),
	status: v.picklist(PROTOCOL_STATUSES),
	date: v.string(),
	startsAt: v.nullable(v.string()),
	endsAt: v.nullable(v.string()),
	dateOnly: v.boolean(),
	hasInternal: v.boolean(),
	indexing: v.string(),
	originKey: v.nullable(v.string()),
	agendaLockedAt: v.nullable(v.string()),
	draftedAt: v.nullable(v.string()),
	publishedAt: v.nullable(v.string()),
	publishedBy: v.nullable(v.string()),
	createdBy: v.nullable(v.string()),
	attachments: v.array(Attachment),
});

const UserData = v.object({
	name: v.string(),
	email: v.string(),
	username: v.nullable(v.string()),
	locale: v.string(),
	settings: v.record(v.string(), v.unknown()),
});

const TemplateData = v.object({
	name: v.string(),
	/** The current version; earlier ones are not exported. Null for a template never saved. */
	current: v.nullable(
		v.object({
			version: v.number(),
			html: v.string(),
			css: v.string(),
			header: v.string(),
			footer: v.string(),
			assets: v.array(v.object({ name: v.string(), fileId: v.string() })),
		}),
	),
});

const PluginSettingData = v.object({
	pluginId: v.string(),
	scope: v.picklist(["global", "user"]),
	/** The user's id for the scope `user`, empty for `global`. */
	scopeId: v.string(),
	...PluginValues.entries,
});

type SettingScope = "global" | "user" | "meetingType";
type Manifests = () => readonly Pick<PluginManifest, "id" | "settings">[];

/** A plugin's stored values without its secrets, by its own schema. */
function plainValues(
	manifests: Manifests,
	pluginId: string,
	scope: SettingScope,
	value: unknown,
): v.InferOutput<typeof PluginValues> {
	const manifest = manifests().find((entry) => entry.id === pluginId);
	if (manifest === undefined) return { values: null, secretsSet: [] };
	const schema = manifest.settings?.[scope];
	const fields = schema === undefined ? [] : settingsFields(schema);
	const stored = value as Values;
	return {
		values: withoutSecrets(fields, stored),
		secretsSet: secretsSet(fields, stored),
	};
}

/** The handlers of a dataset whose rows are read in the order of their id. */
type Source<Row> = {
	/** The rows after `after`, by id, at most `limit`; only those of the owner when the query names one. */
	page(
		tx: Transaction,
		range: {
			after: string | undefined;
			limit: number;
			owner: DatasetQuery["owner"];
		},
	): Promise<Row[]>;
	/** The rows with these ids. */
	byIds(tx: Transaction, ids: string[]): Promise<Row[]>;
	ref(row: Row): DatasetRef;
	/** The records of rows, with what they need from other tables. */
	records(tx: Transaction, rows: Row[]): Promise<DatasetRecord[]>;
};

/** Core's handlers get core's own transaction: the runner's `transact` opens it for the source `core`. */
const own = (db: unknown): Transaction => db as Transaction;

function handlersOf<Row>(
	source: Source<Row>,
): Pick<DatasetDefinition, "list" | "export"> {
	return {
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await source.page(own(db), {
				after: cursor,
				limit: limit + 1,
				owner,
			});
			const refs = rows.slice(0, limit).map((row) => source.ref(row));
			const last = refs.at(-1);
			return {
				refs: refs.filter(
					(ref) =>
						olderThan === undefined ||
						Temporal.Instant.compare(ref.at, olderThan) < 0,
				),
				...(rows.length > limit && last ? { cursor: last.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await source.byIds(own(db), [...ids]);
			return source.records(own(db), rows);
		},
	};
}

/** A small table read whole: its rows in the order of their id, cut to the asked range. */
function wholeTable<Row>(
	all: (tx: Transaction) => Promise<Row[]>,
	idOf: (row: Row) => string,
): Pick<Source<Row>, "page" | "byIds"> {
	return {
		async page(tx, { after, limit }) {
			return (await all(tx))
				.map((row) => ({ row, id: idOf(row) }))
				.sort((a, b) => Number(a.id > b.id) - Number(a.id < b.id))
				.filter(({ id }) => after === undefined || id > after)
				.slice(0, limit)
				.map(({ row }) => row);
		},
		async byIds(tx, ids) {
			const asked = new Set(ids);
			return (await all(tx)).filter((row) => asked.has(idOf(row)));
		},
	};
}

const uuids = (ids: string[]) => ids.filter((id) => UUID.test(id));
const text = (value: { toString(): string } | null) =>
	value === null ? null : value.toString();

function meetingTypes(manifests: Manifests): DatasetDefinition {
	type Row = Awaited<
		ReturnType<Transaction["query"]["meetingType"]["findMany"]>
	>[number];
	// A type has no timestamp; its id (UUIDv7) carries the instant it was created.
	const ref = ({ id }: Row): DatasetRef => ({
		id,
		at: uuidv7Instant(id),
		owners: { meetingType: [id] },
	});
	return {
		name: "meeting-types",
		label: m.dataset_core_meeting_types,
		owners: ["meetingType"],
		schemaVersion: 1,
		schema: MeetingTypeData,
		...handlersOf<Row>({
			page: (tx, { after, limit, owner }) =>
				tx.query.meetingType.findMany({
					where: {
						AND: [
							after === undefined ? {} : { id: { gt: after } },
							owner === undefined ? {} : { id: owner.id },
						],
					},
					orderBy: { id: "asc" },
					limit,
				}),
			byIds: (tx, ids) =>
				tx.query.meetingType.findMany({ where: { id: { in: uuids(ids) } } }),
			ref,
			async records(tx, rows) {
				const access = await tx.query.meetingTypeAccess.findMany({
					where: { typeId: { in: rows.map((row) => row.id) } },
					orderBy: { groupName: "asc" },
				});
				return rows.map((row) => {
					const groups = (level: (typeof access)[number]["level"]) =>
						access
							.filter((entry) => entry.typeId === row.id)
							.filter((entry) => entry.level === level)
							.map((entry) => entry.groupName);
					return {
						...ref(row),
						data: {
							name: row.name,
							shortName: row.shortName,
							anonymousRead: row.anonymousRead,
							indexing: row.indexing,
							recurrence: row.recurrence,
							defaultStartTime: text(row.defaultStartTime),
							defaultDuration: text(row.defaultDuration),
							agendaStart: row.agendaStart,
							agendaEnd: row.agendaEnd,
							fields: row.fields,
							rules: row.rules,
							templateId: row.templateId,
							access: {
								public: groups("public"),
								internal: groups("internal"),
								editorial: groups("editorial"),
								manage: groups("manage"),
							},
							pluginSettings: Object.fromEntries(
								Object.entries(row.pluginConfig as Values).map(
									([pluginId, value]) => [
										pluginId,
										plainValues(manifests, pluginId, "meetingType", value),
									],
								),
							),
						},
					};
				});
			},
		}),
	};
}

/** The columns of a protocol that hold no text. */
const PROTOCOL_COLUMNS = {
	id: true,
	slug: true,
	typeId: true,
	status: true,
	startsAtLocal: true,
	endsAtLocal: true,
	dateOnly: true,
	hasInternal: true,
	indexing: true,
	originKey: true,
	agendaLockedAt: true,
	draftedAt: true,
	publishedAt: true,
	publishedBy: true,
	createdBy: true,
	createdAt: true,
	updatedAt: true,
} as const;

/**
 * Applies `one` to each id in turn and answers the ids it changed. Every id is attempted in the runner's one
 * transaction, so `one` must refuse a record before it writes anything.
 */
async function changedBy(
	ids: readonly string[],
	one: (id: string) => Promise<boolean>,
): Promise<string[]> {
	const changed: string[] = [];
	for (const id of uuids([...ids])) if (await one(id)) changed.push(id);
	return changed;
}

function protocols(
	timeZone: () => Promise<string>,
	purgeProtocol: PurgeRecord,
): DatasetDefinition {
	const find = (
		tx: Transaction,
		where: { ids: string[] } | { after?: string; owner: DatasetQuery["owner"] },
		limit?: number,
	) =>
		tx.query.protocol.findMany({
			columns: PROTOCOL_COLUMNS,
			with: { attachments: { with: { file: true }, orderBy: { name: "asc" } } },
			where:
				"ids" in where
					? { id: { in: where.ids } }
					: {
							AND: [
								where.after === undefined ? {} : { id: { gt: where.after } },
								where.owner === undefined
									? {}
									: where.owner.kind === "protocol"
										? { id: where.owner.id }
										: { typeId: where.owner.id },
							],
						},
			orderBy: { id: "asc" },
			...(limit === undefined ? {} : { limit }),
		});
	type Row = Awaited<ReturnType<typeof find>>[number] & { zone: string };
	const zoned = async (rows: Awaited<ReturnType<typeof find>>) => {
		const zone = await timeZone();
		return rows.map((row) => ({ ...row, zone }));
	};
	// A protocol's age counts from its meeting: the start of its day in the instance's zone.
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: Temporal.PlainDate.from(dateTextOf(row).slice(0, 10))
			.toZonedDateTime(row.zone)
			.toInstant(),
		owners: { protocol: [row.id], meetingType: [row.typeId] },
	});
	return {
		name: "protocols",
		label: m.dataset_core_protocols,
		owners: ["protocol", "meetingType"],
		schemaVersion: 1,
		schema: ProtocolData,
		title: ({ data }) => (data as v.InferOutput<typeof ProtocolData>).slug,
		purge: {
			effect: "delete",
			run: (ids, { db, actor, dryRun }) =>
				changedBy(ids, (id) =>
					purgeProtocol(own(db), id, { actor: auditActorOf(actor), dryRun }),
				),
		},
		...handlersOf<Row>({
			page: async (tx, { after, limit, owner }) =>
				zoned(await find(tx, { after, owner }, limit)),
			byIds: async (tx, ids) => zoned(await find(tx, { ids: uuids(ids) })),
			ref,
			records: async (_tx, rows) =>
				rows.map((row) => ({
					...ref(row),
					createdAt: row.createdAt,
					updatedAt: row.updatedAt,
					data: {
						slug: row.slug,
						typeId: row.typeId,
						status: row.status,
						date: dateTextOf(row),
						startsAt: text(row.startsAtLocal),
						endsAt: text(row.endsAtLocal),
						dateOnly: row.dateOnly,
						hasInternal: row.hasInternal,
						indexing: row.indexing,
						originKey: row.originKey,
						agendaLockedAt: text(row.agendaLockedAt),
						draftedAt: text(row.draftedAt),
						publishedAt: text(row.publishedAt),
						publishedBy: row.publishedBy,
						createdBy: row.createdBy,
						attachments: row.attachments.map((attachment) => ({
							name: attachment.name,
							access: attachment.access,
							mime: attachment.file.mime,
							// An attachment is linked when its file is committed, so both are set.
							size: attachment.file.size!,
							sha256: attachment.file.sha256!,
							uploadedBy: attachment.uploadedBy,
							createdAt: attachment.createdAt.toString(),
						})),
					},
				})),
		}),
	};
}

function users(purgeUser: PurgeRecord): DatasetDefinition {
	const find = (
		tx: Transaction,
		where: { id: { gt: string } | { in: string[] } } | Record<never, never>,
		limit?: number,
	) =>
		tx.query.user.findMany({
			with: { groupSync: { columns: { refreshedAt: true } } },
			where,
			orderBy: { id: "asc" },
			...(limit === undefined ? {} : { limit }),
		});
	type Row = Awaited<ReturnType<typeof find>>[number];
	// An account's age counts from its last activity: every sign-in and every refresh of the groups, which only a
	// request of the user triggers, sets `refreshed_at`. One that never synced counts from its creation.
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: row.groupSync?.refreshedAt ?? instantFromDate(row.createdAt),
		owners: {},
	});
	return {
		name: "users",
		label: m.dataset_core_users,
		owners: [],
		schemaVersion: 1,
		schema: UserData,
		title: ({ data }) => (data as v.InferOutput<typeof UserData>).name,
		purge: {
			effect: "delete",
			run: (ids, { db, actor, dryRun }) =>
				changedBy(ids, (id) =>
					purgeUser(own(db), id, { actor: auditActorOf(actor), dryRun }),
				),
		},
		...handlersOf<Row>({
			page: (tx, { after, limit }) =>
				find(tx, after === undefined ? {} : { id: { gt: after } }, limit),
			byIds: (tx, ids) => find(tx, { id: { in: uuids(ids) } }),
			ref,
			async records(tx, rows) {
				const settings = await tx.query.userSetting.findMany({
					where: { userId: { in: rows.map((row) => row.id) } },
				});
				return rows.map((row) => ({
					...ref(row),
					createdAt: instantFromDate(row.createdAt),
					updatedAt: instantFromDate(row.updatedAt),
					data: {
						name: row.name,
						email: row.email,
						username: row.username,
						locale: row.locale,
						settings: Object.fromEntries(
							settings
								.filter((entry) => entry.userId === row.id)
								.map((entry) => [entry.key, entry.value]),
						),
					},
				}));
			},
		}),
	};
}

function pdfTemplates(): DatasetDefinition {
	type Row = Awaited<
		ReturnType<Transaction["query"]["pdfTemplate"]["findMany"]>
	>[number];
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: row.createdAt,
		owners: {},
	});
	return {
		name: "pdf-templates",
		label: m.dataset_core_pdf_templates,
		owners: [],
		schemaVersion: 1,
		schema: TemplateData,
		...handlersOf<Row>({
			...wholeTable<Row>(
				(tx) => tx.query.pdfTemplate.findMany(),
				(row) => row.id,
			),
			ref,
			async records(tx, rows) {
				const records: DatasetRecord[] = [];
				for (const row of rows) {
					const version = await tx.query.pdfTemplateVersion.findFirst({
						where: { templateId: row.id },
						orderBy: { version: "desc" },
					});
					const assets =
						version === undefined
							? []
							: await tx.query.pdfTemplateAsset.findMany({
									where: { version: version.version },
									orderBy: { name: "asc" },
								});
					records.push({
						...ref(row),
						createdAt: row.createdAt,
						data: {
							name: row.name,
							current:
								version === undefined
									? null
									: {
											version: version.version,
											html: version.html,
											css: version.css,
											header: version.header,
											footer: version.footer,
											assets: assets.map(({ name, fileId }) => ({
												name,
												fileId,
											})),
										},
						},
					});
				}
				return records;
			},
		}),
	};
}

function instanceSettings(): DatasetDefinition {
	type Row = Awaited<
		ReturnType<Transaction["query"]["instanceSetting"]["findMany"]>
	>[number];
	const ref = (row: Row): DatasetRef => ({
		id: row.key,
		at: row.updatedAt,
		owners: {},
	});
	return {
		name: "instance-settings",
		label: m.dataset_core_instance_settings,
		owners: [],
		schemaVersion: 1,
		schema: v.object({ value: v.unknown() }),
		...handlersOf<Row>({
			...wholeTable<Row>(
				(tx) => tx.query.instanceSetting.findMany(),
				(row) => row.key,
			),
			ref,
			records: async (_tx, rows) =>
				rows.map((row) => ({
					...ref(row),
					updatedAt: row.updatedAt,
					data: { value: row.value },
				})),
		}),
	};
}

function pluginSettings(manifests: Manifests): DatasetDefinition {
	type Row = Awaited<
		ReturnType<Transaction["query"]["pluginSetting"]["findMany"]>
	>[number];
	const idOf = (row: Row) => `${row.pluginId}|${row.scope}|${row.scopeId}`;
	const ref = (row: Row): DatasetRef => ({
		id: idOf(row),
		at: row.updatedAt,
		owners: {},
	});
	return {
		name: "plugin-settings",
		label: m.dataset_core_plugin_settings,
		owners: [],
		schemaVersion: 1,
		schema: PluginSettingData,
		...handlersOf<Row>({
			...wholeTable<Row>((tx) => tx.query.pluginSetting.findMany(), idOf),
			ref,
			records: async (_tx, rows) =>
				rows.map((row) => ({
					...ref(row),
					updatedAt: row.updatedAt,
					data: {
						pluginId: row.pluginId,
						scope: row.scope,
						scopeId: row.scopeId,
						...plainValues(manifests, row.pluginId, row.scope, row.value),
					},
				})),
		}),
	};
}

const StoredFileData = v.object({
	/** What the file was for (`attachment`, `export`, …). */
	kind: v.string(),
	mime: v.string(),
	size: v.number(),
	sha256: v.string(),
});

/** The committed files among `ids` (all without it) that nothing links, by id. */
async function unlinkedFiles(
	tx: Transaction,
	range: { after?: string; limit?: number; ids?: string[] },
) {
	const rows = await tx.query.storedFile.findMany({
		where: {
			AND: [
				{ state: "committed" },
				range.ids === undefined ? {} : { id: { in: range.ids } },
				range.after === undefined ? {} : { id: { gt: range.after } },
				{ NOT: { attachments: true } },
				{ NOT: { exports: true } },
				{ NOT: { templateAssets: true } },
				{ NOT: { pluginFiles: true } },
				{ NOT: { instanceExports: true } },
			],
		},
		orderBy: { id: "asc" },
		...(range.limit === undefined ? {} : { limit: range.limit }),
	});
	return rows;
}

/** The ids named anywhere in the instance settings: the share image and the favicon are linked only there. */
async function idsInSettings(tx: Transaction): Promise<Set<string>> {
	const settings = await tx.query.instanceSetting.findMany({
		columns: { value: true },
	});
	return new Set(
		JSON.stringify(settings.map((row) => row.value)).match(
			/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
		),
	);
}

/** Files whose record is gone. An app of an earlier release left them when it deleted a protocol. */
function storedFiles(clock: () => Temporal.Instant): DatasetDefinition {
	type Row = Awaited<ReturnType<typeof unlinkedFiles>>[number];
	const ref = (row: Row): DatasetRef => ({
		id: row.id,
		at: row.createdAt,
		owners: {},
	});
	const byIds = async (tx: Transaction, ids: string[]) => {
		const kept = await idsInSettings(tx);
		return unlinkedFiles(tx, {
			ids: uuids(ids).filter((id) => !kept.has(id)),
		});
	};
	return {
		name: "stored-files",
		label: m.dataset_core_stored_files,
		owners: [],
		schemaVersion: 1,
		schema: StoredFileData,
		bulkExport: false,
		purge: {
			effect: "delete",
			async run(ids, { db }) {
				const rows = await byIds(own(db), [...ids]);
				for (const { id } of rows) {
					await markStoredFileDeleting(own(db), id, clock());
				}
				return rows.map(({ id }) => id);
			},
		},
		async list({ cursor, limit, olderThan }, { db }) {
			const kept = await idsInSettings(own(db));
			const rows = await unlinkedFiles(own(db), {
				after: cursor,
				limit: limit + 1,
			});
			const page = rows.slice(0, limit);
			return {
				refs: page
					.filter(({ id }) => !kept.has(id))
					.map(ref)
					.filter(
						({ at }) =>
							olderThan === undefined ||
							Temporal.Instant.compare(at, olderThan) < 0,
					),
				...(rows.length > limit ? { cursor: page.at(-1)!.id } : {}),
			};
		},
		async export(ids, { db }) {
			return (await byIds(own(db), [...ids])).map((row) => ({
				...ref(row),
				createdAt: row.createdAt,
				// A committed file has both (a check of the table).
				data: {
					kind: row.kind,
					mime: row.mime,
					size: row.size!,
					sha256: row.sha256!,
				},
			}));
		},
	};
}

/** The actor of a purge as the audit log names it: a user or key without an id cannot be named. */
export function auditActorOf({ kind, id }: DatasetActor): AuditActor {
	if (kind === "system" || kind === "anonymous") return { kind };
	return id === undefined ? { kind: "system" } : { kind, id };
}

/** Deletes one record in the transaction; false when it is gone or must stay. It refuses before it writes. */
export type PurgeRecord = (
	tx: Transaction,
	id: string,
	options: { actor: AuditActor; dryRun: boolean },
) => Promise<boolean>;

/** Core's datasets, under the keys `core/<name>`. */
export function coreDatasets(deps: {
	manifests: Manifests;
	/** The instance's time zone, for the age of a protocol. */
	timeZone: () => Promise<string>;
	purgeProtocol: PurgeRecord;
	purgeUser: PurgeRecord;
	clock: () => Temporal.Instant;
}): RegisteredDataset<"core">[] {
	return [
		meetingTypes(deps.manifests),
		protocols(deps.timeZone, deps.purgeProtocol),
		users(deps.purgeUser),
		pdfTemplates(),
		instanceSettings(),
		pluginSettings(deps.manifests),
		storedFiles(deps.clock),
	].map((definition) => ({
		key: `core/${definition.name}`,
		plugin: "core",
		definition,
	}));
}

/** The stored files a core record names by `fileId`, at any depth, whose bytes the export adds. */
export function fileIdsIn(value: unknown): string[] {
	if (Array.isArray(value)) return value.flatMap(fileIdsIn);
	if (typeof value !== "object" || value === null) return [];
	return Object.entries(value).flatMap(([key, entry]) =>
		key === "fileId" && typeof entry === "string" ? [entry] : fileIdsIn(entry),
	);
}
