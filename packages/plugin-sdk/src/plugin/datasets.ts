/*
 * The dataset contract (`ctx.datasets`, ADR 0072): how a plugin describes each of its data sets, so that
 * retention, the bulk export, the import and the person export work on them without reading its tables.
 * A plugin registers a definition in `setup`; the host's runner calls the handlers, each in a transaction on
 * the plugin's own connection, and checks what they answer.
 */
import type { GenericSchema, InferInput, InferOutput } from "valibot";
import type { I18nKey } from "../i18n/types.ts";
import type { Temporal } from "../time/index.ts";
import type { PluginDb } from "./context.ts";
import type { PluginId } from "./id.ts";

/** The kinds of owner a record can be listed by. */
export type DatasetOwnerKind = "person" | "protocol" | "meetingType";

/** Every owner kind, in a fixed order. */
export const DATASET_OWNER_KINDS: readonly DatasetOwnerKind[] = [
	"person",
	"protocol",
	"meetingType",
];

/** The owners of a record, by kind: the ids of the persons, protocols or meeting types it belongs to. */
export type DatasetOwners = {
	readonly [K in DatasetOwnerKind]?: readonly string[];
};

/** A record without its data: what `list` answers. */
export interface DatasetRef {
	/** The record's id, unique within the dataset. */
	readonly id: string;
	/**
	 * The instant the record's age is measured from. Its meaning belongs to the dataset and is documented
	 * with it: a protocol's meeting date, an account's last activity, a mail's sending time.
	 */
	readonly at: Temporal.Instant;
	readonly owners: DatasetOwners;
}

/** A record as `export` answers it and `import` receives it. `data` holds JSON values only. */
export interface DatasetRecord<T = unknown> extends DatasetRef {
	readonly createdAt?: Temporal.Instant;
	readonly updatedAt?: Temporal.Instant;
	readonly data: T;
}

/** The largest page `list` is asked for. */
export const DATASET_PAGE_LIMIT = 1000;

/** What `list` is asked for: one page, optionally only one owner's records or only records older than an instant. */
export interface DatasetQuery {
	/** The most references to answer, from 1 to `DATASET_PAGE_LIMIT`. */
	readonly limit: number;
	/** The `cursor` of the previous page; absent for the first page. */
	readonly cursor?: string;
	/** Only the records of this owner; the kind is one the dataset declares. */
	readonly owner?: { readonly kind: DatasetOwnerKind; readonly id: string };
	/** Only the records whose `at` is earlier than this instant. */
	readonly olderThan?: Temporal.Instant;
}

/** One page of references; `cursor` is present when there are more. */
export interface DatasetPage {
	readonly refs: readonly DatasetRef[];
	readonly cursor?: string;
}

/** The actor a purge or an import runs for. */
export interface DatasetActor {
	readonly kind: "user" | "token" | "system" | "anonymous";
	readonly id?: string;
}

/** What `list` and `export` get: a transaction on the plugin's own connection. */
export interface DatasetReadContext {
	readonly db: PluginDb;
}

/**
 * What `purge` and `import` get. On a dry run the host rolls the transaction back afterwards, so the handler
 * runs exactly as for real; it skips only effects outside the database (stored files, enqueued jobs).
 */
export interface DatasetWriteContext extends DatasetReadContext {
	readonly actor: DatasetActor;
	readonly dryRun: boolean;
}

/**
 * What a purge does to a record: `delete` removes it; `forget` removes the personal data, after which the
 * record is no longer listed for its person.
 */
export type DatasetPurgeEffect = "delete" | "forget";

/** The report of an import, by record id. */
export interface DatasetImportReport {
	readonly created: readonly string[];
	readonly updated: readonly string[];
	readonly unchanged: readonly string[];
	readonly errors: readonly DatasetImportError[];
}

/** A record that was not imported, with a reason an admin can read. */
export interface DatasetImportError {
	readonly id: string;
	readonly reason: I18nKey;
}

/**
 * A data set of a plugin (`ctx.datasets.register`). Every handler is idempotent: the jobs that call them are
 * delivered at least once.
 */
export interface DatasetDefinition<S extends GenericSchema = GenericSchema> {
	/** A lowercase word; the registration key is `<plugin>/<name>`. */
	readonly name: string;
	readonly label: I18nKey;
	/** The owner kinds the records can be listed by; at least one. */
	readonly owners: readonly DatasetOwnerKind[];
	/** The version of the shape of `data`, a positive integer; raised when the shape changes. */
	readonly schemaVersion: number;
	/** The shape of a record's `data`: exported data is checked against it and imported data validated by it. */
	readonly schema: S;
	/** One page of references, filtered by the query's owner and age. */
	list(query: DatasetQuery, context: DatasetReadContext): Promise<DatasetPage>;
	/** The records of these ids; an id that does not exist is left out. */
	export(
		ids: readonly string[],
		context: DatasetReadContext,
	): Promise<readonly DatasetRecord<InferInput<S>>[]>;
	/**
	 * Applies the effect to the records of these ids and answers the ids it changed. An id already purged is
	 * skipped. With the effect `forget` the dataset declares the owner kind `person`.
	 */
	readonly purge?: {
		readonly effect: DatasetPurgeEffect;
		run(
			ids: readonly string[],
			context: DatasetWriteContext,
		): Promise<readonly string[]>;
	};
	/** Creates or updates the records (their data already validated); the same records again are `unchanged`. */
	import?(
		records: readonly DatasetRecord<InferOutput<S>>[],
		context: DatasetWriteContext,
	): Promise<DatasetImportReport>;
	/** A short plain name of a record, for the lists an admin reads (a slug, a person's name). */
	title?(record: DatasetRecord<InferOutput<S>>): string;
	/**
	 * `false` keeps the dataset out of the instance export: for a projection that is rebuilt from the protocol
	 * texts, which the export holds anyway. Default: exported.
	 */
	readonly bulkExport?: boolean;
	/** A readable summary of a record in Markdown, in the given locale (for the person export). */
	summarize?(
		record: DatasetRecord<InferOutput<S>>,
		options: { readonly locale: string },
	): string;
}

/** A dataset as a caller sees it: what it is and what it supports. */
export interface DatasetInfo {
	/** `<plugin>/<name>`, or `core/<name>`. */
	readonly key: string;
	readonly plugin: PluginId | "core";
	readonly name: string;
	readonly label: I18nKey;
	readonly owners: readonly DatasetOwnerKind[];
	readonly schemaVersion: number;
	/** The purge effect, when the dataset can be purged. */
	readonly purge?: DatasetPurgeEffect;
	readonly importable: boolean;
	readonly summarizes: boolean;
	/** Whether the instance export contains it. */
	readonly bulkExport: boolean;
}

/**
 * What a plugin may do with the datasets of core and of the other plugins (`datasetAccess` in its manifest):
 * read them, or read and purge them.
 */
export type DatasetAccess = "read" | "purge";

/**
 * The calls on every dataset of the instance, for a plugin whose manifest declares `datasetAccess`; without it
 * each of them throws. Each call runs in a transaction of its own on the connection of the dataset's owner, so it
 * is never atomic with the caller's own writes: a caller must be able to repeat it.
 */
export interface DatasetConsumer {
	/** The datasets of core and of the active plugins. */
	all(): DatasetInfo[];
	/** One page of references; a page may hold fewer than the limit and still name a cursor. */
	list(key: string, query: DatasetQuery): Promise<DatasetPage>;
	/** The records of these ids; an id that does not exist is left out. */
	export(key: string, ids: readonly string[]): Promise<DatasetRecord[]>;
	/** A short name for each of these records, by id: the dataset's `title`, else the id. */
	titles(key: string, ids: readonly string[]): Promise<Map<string, string>>;
	/**
	 * Purges the records of these ids and answers the ids that were changed. Needs `datasetAccess: "purge"`. The
	 * host audits a purge that changed something. A dry run answers the same and changes nothing.
	 */
	purge(
		key: string,
		options: {
			ids: readonly string[];
			actor: DatasetActor;
			dryRun?: boolean;
		},
	): Promise<string[]>;
}

/**
 * `ctx.datasets`: registers the plugin's data sets (see `DatasetDefinition`), and calls every dataset of the
 * instance for a plugin that declares `datasetAccess` (see `DatasetConsumer`).
 */
export interface Datasets extends DatasetConsumer {
	register<S extends GenericSchema>(definition: DatasetDefinition<S>): void;
}
