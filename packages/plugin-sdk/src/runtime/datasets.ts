/*
 * The dataset runner (ADR 0072): how core calls the data sets the plugins registered (`ctx.datasets`).
 * Every handler runs in one transaction on the owning plugin's connection. What a handler answers is
 * checked against the query and the dataset's schema, and a mismatch is a bug in the plugin
 * (`DatasetContractError`). A dry run of a purge or an import runs the real handler and rolls its
 * transaction back, so its report is the real run's on the same data. The application and the testkit
 * build the runner from this same code.
 */
import * as v from "valibot";
import { requireSystem } from "../plugin/acting.ts";
import type { PluginDb } from "../plugin/context.ts";
import {
	DATASET_OWNER_KINDS,
	DATASET_PAGE_LIMIT,
	type DatasetAccess,
	type DatasetActor,
	type DatasetConsumer,
	type DatasetImportError,
	type DatasetImportReport,
	type DatasetInfo,
	type DatasetPage,
	type DatasetQuery,
	type DatasetRecord,
	type DatasetRef,
	type DatasetSubject,
	type DatasetSummaryOptions,
	type DisclosedRecord,
	type DiscloseOptions,
} from "../plugin/datasets.ts";
import type { Acting, ActorRef } from "./acting.ts";
import type { I18nKey } from "../i18n/types.ts";
import type { PluginId } from "../plugin/id.ts";
import { Temporal } from "../time/index.ts";
import type { DatasetSource, RegisteredDataset } from "./registrations.ts";

/** Runs `fn` in one transaction on the source's own connection: the plugin's, or core's. */
export type DatasetTransaction<Source extends DatasetSource = PluginId> = <T>(
	plugin: Source,
	fn: (tx: PluginDb) => Promise<T>,
) => Promise<T>;

/** Why the runner refused a call: the caller asked for something the dataset does not offer. */
export type DatasetErrorCode =
	"unknown-dataset" | "unsupported" | "invalid-query" | "schema-version";

/** A call the runner refused before any handler ran. */
export class DatasetError extends Error {
	override name = "DatasetError";
	constructor(
		readonly code: DatasetErrorCode,
		message: string,
	) {
		super(message);
	}
}

/** A handler answered something the contract does not allow: a bug in the plugin. */
export class DatasetContractError extends Error {
	override name = "DatasetContractError";
}

export type { DatasetInfo } from "../plugin/datasets.ts";

export interface DatasetRunner {
	/** The datasets of the active plugins. */
	all(): DatasetInfo[];
	/** One page of references. */
	list(key: string, query: DatasetQuery): Promise<DatasetPage>;
	/** The records of these ids, their data parsed by the schema. */
	export(key: string, ids: readonly string[]): Promise<DatasetRecord[]>;
	/** A short name for each of these records, by id: the dataset's `title`, else the id. */
	titles(key: string, ids: readonly string[]): Promise<Map<string, string>>;
	/** The records of these ids that the subject owns, as whoever calls may give them to the subject. */
	disclose(key: string, options: DiscloseOptions): Promise<DisclosedRecord[]>;
	/** The Markdown summary of an exported record, or `undefined` when the dataset has none. */
	summarize(
		key: string,
		record: DatasetRecord,
		options: DatasetSummaryOptions,
	): string | undefined;
	/** Purges the records of these ids; answers the ids that were changed. */
	purge(
		key: string,
		options: { ids: readonly string[]; actor: DatasetActor; dryRun?: boolean },
	): Promise<string[]>;
	/** Imports records of the given schema version; records that do not match are reported as errors. */
	import(
		key: string,
		options: {
			schemaVersion: number;
			records: readonly DatasetRecord[];
			actor: DatasetActor;
			dryRun?: boolean;
		},
	): Promise<DatasetImportReport>;
}

export interface DatasetRunnerDeps<Source extends DatasetSource = PluginId> {
	/** The data sets to run: a plugin registry, or one that adds core's own. */
	registrations: {
		datasets(): RegisteredDataset<Source>[];
		dataset(key: string): RegisteredDataset<Source> | undefined;
	};
	transact: DatasetTransaction<Source>;
	/** `fn` for whoever acts now, wherever it is called: `transact` runs the handlers at system level. */
	bind: Acting<ActorRef>["bind"];
	/**
	 * The reasons of the import errors the runner reports itself: the SDK's messages
	 * `ui_dataset_record_invalid` and `ui_dataset_record_duplicate`. The host passes its compiled messages,
	 * because this module is loaded by plain Node too, where message modules do not resolve.
	 */
	reasons: { invalid: I18nKey; duplicate: I18nKey };
}

/** Thrown inside a dry run's transaction to roll it back; carries the handler's answer out. */
class RollBack<T> {
	constructor(readonly result: T) {}
}

const ID = v.pipe(v.string(), v.minLength(1));
const INSTANT = v.instance(Temporal.Instant);
const OWNERS = v.strictObject(
	Object.fromEntries(
		DATASET_OWNER_KINDS.map((kind) => [kind, v.optional(v.array(ID))]),
	),
);
const REF = v.object({ id: ID, at: INSTANT, owners: OWNERS });
const COUNT = v.pipe(v.number(), v.integer(), v.minValue(0));
const ENVELOPE = v.object({
	...REF.entries,
	createdAt: v.optional(INSTANT),
	updatedAt: v.optional(INSTANT),
	data: v.unknown(),
});

/** A data set of any source. */
type AnyDataset = RegisteredDataset<DatasetSource>;

export function createDatasetRunner<Source extends DatasetSource = PluginId>({
	registrations,
	transact,
	bind,
	reasons,
}: DatasetRunnerDeps<Source>): DatasetRunner {
	function find(key: string): RegisteredDataset<Source> {
		const entry = registrations.dataset(key);
		if (entry === undefined) {
			throw new DatasetError("unknown-dataset", `No active dataset ${key}`);
		}
		return entry;
	}

	/** Runs `fn` in the plugin's transaction, rolled back afterwards when `dryRun` is set. */
	async function write<T>(
		entry: RegisteredDataset<Source>,
		dryRun: boolean,
		fn: (tx: PluginDb) => Promise<T>,
	): Promise<T> {
		try {
			return await transact(entry.plugin, async (tx) => {
				const result = await fn(tx);
				if (dryRun) throw new RollBack(result);
				return result;
			});
		} catch (caught) {
			if (caught instanceof RollBack) return caught.result as T;
			throw caught;
		}
	}

	async function exportRecords(
		key: string,
		ids: readonly string[],
	): Promise<DatasetRecord[]> {
		const entry = find(key);
		const asked = new Set(ids);
		const records = await transact(entry.plugin, (db) =>
			entry.definition.export(ids, { db }),
		);
		const seen = new Set<string>();
		return records.map((record) => {
			const envelope = v.safeParse(ENVELOPE, record);
			if (!envelope.success) {
				throw contract(entry, "exported a record whose envelope is invalid");
			}
			if (!asked.has(record.id) || seen.has(record.id)) {
				throw contract(
					entry,
					`exported the record ${record.id}, which was not asked for or came twice`,
				);
			}
			seen.add(record.id);
			const data = v.safeParse(entry.definition.schema, record.data);
			if (!data.success) {
				throw contract(
					entry,
					`exported the record ${record.id}, whose data does not match its schema`,
				);
			}
			return { ...record, data: data.output };
		});
	}

	return {
		all: () =>
			registrations.datasets().map(({ key, plugin, definition }) => ({
				key,
				plugin,
				name: definition.name,
				label: definition.label,
				owners: definition.owners,
				schemaVersion: definition.schemaVersion,
				...(definition.purge ? { purge: definition.purge.effect } : {}),
				importable: definition.import !== undefined,
				summarizes: definition.summarize !== undefined,
				discloses: definition.disclose !== undefined,
				bulkExport: definition.bulkExport !== false,
			})),

		async list(key, query) {
			const entry = find(key);
			checkQuery(entry, query);
			const page = await transact(entry.plugin, (db) =>
				entry.definition.list(query, { db }),
			);
			return checkPage(entry, query, page);
		},

		export: exportRecords,

		async titles(key, ids) {
			const { definition } = find(key);
			const titles = new Map<string, string>();
			if (ids.length === 0) return titles;
			for (const record of await exportRecords(key, ids)) {
				titles.set(record.id, definition.title?.(record) ?? record.id);
			}
			return titles;
		},

		async disclose(key, { ids, subject, locale, timeZone }) {
			const entry = find(key);
			const { definition } = entry;
			if (definition.disclose === undefined) {
				throw unsupported(entry, "disclose");
			}
			const disclose = bind(definition.disclose.bind(definition));
			const own = (await exportRecords(key, ids)).filter((record) =>
				belongsTo(record, subject),
			);
			return transact(entry.plugin, async (db) => {
				const disclosed: DisclosedRecord[] = [];
				for (const record of own) {
					const answer = await disclose(record, { db, subject });
					const data = v.safeParse(definition.schema, answer.data);
					if (
						!data.success ||
						!v.is(COUNT, answer.others) ||
						!v.is(COUNT, answer.internal)
					) {
						throw contract(
							entry,
							`disclosed the record ${record.id} in a form that is invalid`,
						);
					}
					const reduced: DatasetRecord = {
						...record,
						owners: ownersFor(record, subject),
						data: data.output,
					};
					const summary = definition.summarize?.(reduced, {
						locale,
						timeZone,
					});
					disclosed.push({
						...reduced,
						others: answer.others,
						internal: answer.internal,
						...(summary === undefined ? {} : { summary }),
					});
				}
				return disclosed;
			});
		},

		summarize(key, record, options) {
			return find(key).definition.summarize?.(record, options);
		},

		async purge(key, { ids, actor, dryRun = false }) {
			const entry = find(key);
			const purge = entry.definition.purge;
			if (purge === undefined) throw unsupported(entry, "purge");
			const asked = new Set(ids);
			const purged = await write(entry, dryRun, (db) =>
				purge.run(ids, { db, actor, dryRun }),
			);
			const stray = purged.find((id) => !asked.has(id));
			if (stray !== undefined) {
				throw contract(entry, `purged ${stray}, which was not asked for`);
			}
			return [...new Set(purged)];
		},

		async import(key, { schemaVersion, records, actor, dryRun = false }) {
			const entry = find(key);
			const { definition } = entry;
			if (definition.import === undefined) throw unsupported(entry, "import");
			if (schemaVersion !== definition.schemaVersion) {
				throw new DatasetError(
					"schema-version",
					`${entry.key} imports schema version ${definition.schemaVersion}, not ${schemaVersion}`,
				);
			}
			const errors: DatasetImportError[] = [];
			const valid: DatasetRecord[] = [];
			const ids = new Set<string>();
			for (const [index, record] of records.entries()) {
				const envelope = v.safeParse(ENVELOPE, record);
				const data = envelope.success
					? v.safeParse(definition.schema, record.data)
					: undefined;
				const id = idOf(record, index);
				if (!envelope.success || !data?.success) {
					errors.push({ id, reason: reasons.invalid });
				} else if (ids.has(id)) {
					errors.push({ id, reason: reasons.duplicate });
				} else {
					ids.add(id);
					valid.push({ ...record, data: data.output });
				}
			}
			const importer = definition.import.bind(definition);
			const report = await write(entry, dryRun, (db) =>
				importer(valid, { db, actor, dryRun }),
			);
			const reported = [
				...report.created,
				...report.updated,
				...report.unchanged,
				...report.errors.map((error) => error.id),
			];
			const stray = reported.find((id) => !ids.has(id));
			if (stray !== undefined) {
				throw contract(entry, `reported ${stray}, which was not imported`);
			}
			return {
				created: [...report.created],
				updated: [...report.updated],
				unchanged: [...report.unchanged],
				errors: [...errors, ...report.errors],
			};
		},
	};
}

/** A plugin called a dataset of another owner without declaring the access in its manifest. */
export class DatasetAccessError extends Error {
	override name = "DatasetAccessError";
	constructor(plugin: PluginId, needed: DatasetAccess) {
		super(
			`${plugin} calls the instance's datasets, which needs datasetAccess: "${needed}" in its manifest`,
		);
	}
}

export interface DatasetConsumerDeps {
	plugin: PluginId;
	/** The manifest's `datasetAccess`. */
	access: DatasetAccess | undefined;
	/** The runner over every dataset of the instance, read at each call. */
	runner: () => DatasetRunner;
	/** Whoever the plugin's code acts for now. */
	actor(): DatasetActor;
	/** Audits a real purge that changed something. */
	purged(entry: {
		plugin: PluginId;
		dataset: string;
		count: number;
		actor: DatasetActor;
	}): Promise<void>;
}

/**
 * The dataset calls of one plugin (`ctx.datasets`), refused without the access its manifest declares. The records
 * are everybody's, whatever a reader may see of them, so the calls need the system level. Only `disclose` answers
 * a user: with what that user may read.
 */
export function createDatasetConsumer({
	plugin,
	access,
	runner,
	actor,
	purged,
}: DatasetConsumerDeps): DatasetConsumer {
	const allowed = (needed: DatasetAccess): DatasetRunner => {
		if (access !== "purge" && access !== needed) {
			throw new DatasetAccessError(plugin, needed);
		}
		return runner();
	};
	const asSystem = (needed: DatasetAccess, call: string): DatasetRunner => {
		const found = allowed(needed);
		requireSystem({ actor }, `ctx.datasets.${call}`);
		return found;
	};
	return {
		all: () => allowed("read").all(),
		list: async (key, query) => asSystem("read", "list").list(key, query),
		export: async (key, ids) => asSystem("read", "export").export(key, ids),
		titles: async (key, ids) => asSystem("read", "titles").titles(key, ids),
		disclose: async (key, options) => allowed("read").disclose(key, options),
		async purge(key, options) {
			const ids = await asSystem("purge", "purge").purge(key, {
				...options,
				actor: actor(),
			});
			if (ids.length > 0 && !options.dryRun) {
				await purged({
					plugin,
					dataset: key,
					count: ids.length,
					actor: actor(),
				});
			}
			return ids;
		},
	};
}

/** Refuses a query the dataset cannot answer, before its handler runs. */
function checkQuery(entry: AnyDataset, query: DatasetQuery): void {
	const { limit, owner, olderThan, cursor } = query;
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > DATASET_PAGE_LIMIT) {
		throw invalidQuery(
			entry,
			`a limit from 1 to ${DATASET_PAGE_LIMIT}, not ${limit}`,
		);
	}
	if (owner !== undefined && !entry.definition.owners.includes(owner.kind)) {
		throw invalidQuery(entry, `no listing by ${owner.kind}`);
	}
	if (
		owner !== undefined &&
		(typeof owner.id !== "string" || owner.id === "")
	) {
		throw invalidQuery(entry, "an owner id");
	}
	if (olderThan !== undefined && !(olderThan instanceof Temporal.Instant)) {
		throw invalidQuery(entry, "olderThan as an instant");
	}
	if (cursor !== undefined && typeof cursor !== "string") {
		throw invalidQuery(entry, "a cursor from a previous page");
	}
}

/** Checks that a page keeps to the query: its size, its owner and its age. */
function checkPage(
	entry: AnyDataset,
	query: DatasetQuery,
	page: DatasetPage,
): DatasetPage {
	if (page.refs.length > query.limit) {
		throw contract(entry, "listed more references than the limit");
	}
	if (page.cursor !== undefined && typeof page.cursor !== "string") {
		throw contract(entry, "answered a cursor that is not a string");
	}
	for (const ref of page.refs) {
		if (!v.is(REF, ref)) {
			throw contract(entry, "listed a reference that is invalid");
		}
		if (query.owner !== undefined && !ownedBy(ref, query.owner)) {
			throw contract(entry, `listed ${ref.id}, which the owner does not own`);
		}
		if (
			query.olderThan !== undefined &&
			Temporal.Instant.compare(ref.at, query.olderThan) >= 0
		) {
			throw contract(entry, `listed ${ref.id}, which is not old enough`);
		}
	}
	return {
		refs: page.refs.map(({ id, at, owners }) => ({ id, at, owners })),
		...(page.cursor !== undefined ? { cursor: page.cursor } : {}),
	};
}

/** A record's id for the report, or its position when it has none (`#3`). */
function idOf(record: unknown, index: number): string {
	const id = (record as { id?: unknown } | null | undefined)?.id;
	return typeof id === "string" && id !== "" ? id : `#${index}`;
}

function ownedBy(
	ref: DatasetRef,
	owner: NonNullable<DatasetQuery["owner"]>,
): boolean {
	return ref.owners[owner.kind]?.includes(owner.id) ?? false;
}

/** Whether the subject owns the record under one of their ids. */
function belongsTo(ref: DatasetRef, subject: DatasetSubject): boolean {
	return (["person", "user"] as const).some((kind) =>
		ref.owners[kind]?.some((id) => subject[kind]?.includes(id)),
	);
}

/** The record's owners without the people and accounts that are not the subject. */
function ownersFor(
	{ owners }: DatasetRef,
	subject: DatasetSubject,
): DatasetRef["owners"] {
	const only = (kind: "person" | "user") =>
		owners[kind] === undefined
			? {}
			: { [kind]: owners[kind].filter((id) => subject[kind]?.includes(id)) };
	return { ...owners, ...only("person"), ...only("user") };
}

function contract(entry: AnyDataset, what: string) {
	return new DatasetContractError(`The dataset ${entry.key} ${what}`);
}

function invalidQuery(entry: AnyDataset, what: string) {
	return new DatasetError(
		"invalid-query",
		`The dataset ${entry.key} needs ${what}`,
	);
}

function unsupported(entry: AnyDataset, operation: string) {
	return new DatasetError(
		"unsupported",
		`The dataset ${entry.key} does not support ${operation}`,
	);
}
