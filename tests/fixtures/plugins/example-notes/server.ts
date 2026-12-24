import {
	defineServer,
	type DatasetPage,
	type DatasetQuery,
	type DatasetRef,
	type PluginDb,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	lt,
	type SQL,
} from "drizzle-orm";
import { pgSchema, text } from "drizzle-orm/pg-core";
import * as v from "valibot";
import { messageReference } from "../../../helpers/plugin-samples.ts";
import manifest from "./manifest.ts";

/*
 * The dataset fixture's table and datasets. `notes` can be deleted and imported, `authorship` forgets the
 * author, `titles` imports titles but cannot be purged. `broken-import` refuses every record it imports and
 * `broken-paging` answers the same cursor on every page, and `broken-disclosure` names another person: the
 * testkit's dataset checks must catch them.
 */

export const notes = pgSchema("plugin_example_notes").table("notes", {
	id: text("id").primaryKey(),
	author: text("author"),
	protocol: text("protocol").notNull(),
	writtenAt: text("written_at").notNull(),
	title: text("title").notNull(),
});

type Note = typeof notes.$inferSelect;

/** An instant as the table stores it: fixed width, so the text order is the time order. */
export const stored = (at: Temporal.Instant) =>
	at.toString({ smallestUnit: "millisecond" });

const atOf = (note: Note) => Temporal.Instant.from(note.writtenAt);

/** The rows of one page: the query's filters, by id after the cursor, with one row more to see if there are more. */
async function page(
	db: PluginDb,
	query: DatasetQuery,
	base: readonly SQL[] = [],
): Promise<{ rows: Note[]; cursor?: string }> {
	const conditions = [...base];
	if (query.owner?.kind === "person") {
		conditions.push(eq(notes.author, query.owner.id));
	}
	if (query.owner?.kind === "protocol") {
		conditions.push(eq(notes.protocol, query.owner.id));
	}
	if (query.olderThan !== undefined) {
		conditions.push(lt(notes.writtenAt, stored(query.olderThan)));
	}
	if (query.cursor !== undefined) conditions.push(gt(notes.id, query.cursor));
	const rows = await db
		.select()
		.from(notes)
		.where(and(...conditions))
		.orderBy(asc(notes.id))
		.limit(query.limit + 1);
	const kept = rows.slice(0, query.limit);
	return rows.length > query.limit
		? { rows: kept, cursor: kept.at(-1)!.id }
		: { rows: kept };
}

function pageOf(
	result: { rows: Note[]; cursor?: string },
	refOf: (note: Note) => DatasetRef,
): DatasetPage {
	return {
		refs: result.rows.map(refOf),
		...(result.cursor !== undefined ? { cursor: result.cursor } : {}),
	};
}

const rowsOf = (db: PluginDb, ids: readonly string[]) =>
	db
		.select()
		.from(notes)
		.where(inArray(notes.id, [...ids]));

const byProtocol = (note: Note): DatasetRef => ({
	id: note.id,
	at: atOf(note),
	owners: { protocol: [note.protocol] },
});

const titleSchema = v.object({ title: v.pipe(v.string(), v.minLength(1)) });

/** A dataset over the notes by protocol, for the broken ones. */
const titlesBase = {
	label: messageReference("plugin_example_notes_titles"),
	owners: ["protocol"] as const,
	schemaVersion: 1,
	schema: titleSchema,
	list: async (query: DatasetQuery, { db }: { db: PluginDb }) =>
		pageOf(await page(db, query), byProtocol),
	export: async (ids: readonly string[], { db }: { db: PluginDb }) =>
		(await rowsOf(db, ids)).map((note) => ({
			...byProtocol(note),
			data: { title: note.title },
		})),
};

export default defineServer({
	manifest,
	actions: {},
	setup: ({ datasets }) => {
		const noteRef = (note: Note): DatasetRef => ({
			id: note.id,
			at: atOf(note),
			owners: {
				protocol: [note.protocol],
				...(note.author !== null ? { person: [note.author] } : {}),
			},
		});
		datasets.register({
			name: "notes",
			label: messageReference("plugin_example_notes_notes"),
			owners: ["person", "protocol"],
			schemaVersion: 1,
			schema: v.object({
				author: v.nullable(v.string()),
				protocol: v.string(),
				title: v.pipe(v.string(), v.minLength(1)),
			}),
			list: async (query, { db }) => pageOf(await page(db, query), noteRef),
			export: async (ids, { db }) =>
				(await rowsOf(db, ids)).map((note) => ({
					...noteRef(note),
					createdAt: atOf(note),
					updatedAt: atOf(note),
					data: {
						author: note.author,
						protocol: note.protocol,
						title: note.title,
					},
				})),
			purge: {
				effect: "delete",
				run: async (ids, { db }) =>
					(
						await db
							.delete(notes)
							.where(inArray(notes.id, [...ids]))
							.returning({ id: notes.id })
					).map((row) => row.id),
			},
			import: async (records, { db }) => {
				const report = {
					created: [] as string[],
					updated: [] as string[],
					unchanged: [] as string[],
					errors: [],
				};
				for (const record of records) {
					const row = {
						id: record.id,
						author: record.data.author,
						protocol: record.data.protocol,
						writtenAt: stored(record.at),
						title: record.data.title,
					};
					const [existing] = await rowsOf(db, [record.id]);
					if (existing === undefined) {
						await db.insert(notes).values(row);
						report.created.push(record.id);
					} else if (
						existing.author === row.author &&
						existing.protocol === row.protocol &&
						existing.writtenAt === row.writtenAt &&
						existing.title === row.title
					) {
						report.unchanged.push(record.id);
					} else {
						await db.update(notes).set(row).where(eq(notes.id, record.id));
						report.updated.push(record.id);
					}
				}
				return report;
			},
			// A note is its author's alone.
			disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
			summarize: (record) => `### ${record.data.title}`,
		});

		const authored = isNotNull(notes.author);
		const authorRef = (note: Note): DatasetRef => ({
			id: note.id,
			at: atOf(note),
			owners: { person: [note.author!] },
		});
		const authorsBase = {
			label: messageReference("plugin_example_notes_authorship"),
			owners: ["person"] as const,
			schemaVersion: 1,
			schema: v.object({ author: v.string() }),
			list: async (query: DatasetQuery, { db }: { db: PluginDb }) =>
				pageOf(await page(db, query, [authored]), authorRef),
			export: async (ids: readonly string[], { db }: { db: PluginDb }) =>
				(
					await db
						.select()
						.from(notes)
						.where(and(inArray(notes.id, [...ids]), authored))
				).map((note) => ({
					...authorRef(note),
					data: { author: note.author! },
				})),
		};
		datasets.register({
			...authorsBase,
			name: "broken-disclosure",
			disclose: async () => ({
				data: { author: "p-2" },
				others: 0,
				internal: 0,
			}),
		});
		datasets.register({
			...authorsBase,
			name: "authorship",
			purge: {
				effect: "forget",
				run: async (ids, { db }) =>
					(
						await db
							.update(notes)
							.set({ author: null })
							.where(and(inArray(notes.id, [...ids]), authored))
							.returning({ id: notes.id })
					).map((row) => row.id),
			},
		});

		datasets.register({
			...titlesBase,
			name: "titles",
			import: async (records, { db }) => {
				const report = {
					created: [] as string[],
					updated: [] as string[],
					unchanged: [] as string[],
					errors: [] as {
						id: string;
						reason: ReturnType<typeof messageReference>;
					}[],
				};
				for (const record of records) {
					const [existing] = await rowsOf(db, [record.id]);
					if (existing === undefined) {
						report.errors.push({
							id: record.id,
							reason: messageReference("plugin_example_notes_missing"),
						});
					} else if (existing.title === record.data.title) {
						report.unchanged.push(record.id);
					} else {
						await db
							.update(notes)
							.set({ title: record.data.title })
							.where(eq(notes.id, record.id));
						report.updated.push(record.id);
					}
				}
				return report;
			},
		});

		datasets.register({
			...titlesBase,
			name: "broken-import",
			import: async (records) => ({
				created: [],
				updated: [],
				unchanged: [],
				errors: records.map((record) => ({
					id: record.id,
					reason: messageReference("plugin_example_notes_refused"),
				})),
			}),
		});

		datasets.register({
			...titlesBase,
			name: "broken-paging",
			list: async (_query, { db }) => {
				const { rows } = await page(db, { limit: 1 });
				return { refs: rows.map(byProtocol), cursor: "again" };
			},
		});
	},
});
