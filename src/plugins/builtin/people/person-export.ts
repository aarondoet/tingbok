/*
 * The export of everything the datasets hold about one person, for a request under data protection law (ADR 0075):
 * a ZIP with the records as JSON, a summary to read and a manifest. The datasets answer what may be given to the
 * person; nothing here knows what a record holds, so a dataset that does not disclose is only named.
 */
import {
	type DatasetConsumer,
	type DatasetInfo,
	type DatasetSubject,
	type PluginDb,
	type ServerContext,
	summarySection,
	summaryText,
} from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { eq, or, sql } from "drizzle-orm";
import { buffer } from "node:stream/consumers";
import { ZipFile } from "yazl";
import { m } from "./i18n.gen.js";
import { person } from "./schema.ts";
import { PeopleError, type PeopleService } from "./service.ts";

export type PersonExportDeps = {
	service: Pick<PeopleService, "getPerson">;
	datasets: Pick<DatasetConsumer, "all" | "list" | "disclose">;
	users: Pick<ServerContext["users"], "get">;
	audit: ServerContext["audit"]["write"];
	timeZone(): Promise<string>;
	now(): Temporal.Instant;
};

/** The archive and what it leaves out, which the page tells the exporting user. */
export type PersonExport = {
	filename: string;
	zip: Buffer;
	/** How many entries about other people were removed. */
	others: number;
	/** How many internal texts were left out because the exporting user may not read them. */
	internal: number;
	/** The kinds of data that hold something about the person but cannot be exported. */
	notIncluded: string[];
};

/** The references read, and the records disclosed, at once. */
export const PAGE_SIZE = 200;

/** One export at a time on all instances: two could wait for each other's connections. */
async function lock(db: PluginDb): Promise<void> {
	// raw-sql: an advisory lock has no builder.
	const [row] = (await db.execute(
		sql`SELECT pg_try_advisory_xact_lock(hashtext('builtin:people/person-export')) AS free`,
	)) as unknown as [{ free: boolean }];
	if (!row.free) throw new PeopleError("export-busy");
}

/** The ids of the records that belong to any of the subject's ids. */
async function recordIds(
	datasets: PersonExportDeps["datasets"],
	dataset: DatasetInfo,
	subject: Required<DatasetSubject>,
): Promise<string[]> {
	const found = new Set<string>();
	for (const kind of ["person", "user"] as const) {
		if (!dataset.owners.includes(kind)) continue;
		for (const id of subject[kind]) {
			let cursor: string | undefined;
			do {
				const page = await datasets.list(dataset.key, {
					limit: PAGE_SIZE,
					owner: { kind, id },
					...(cursor === undefined ? {} : { cursor }),
				});
				for (const ref of page.refs) found.add(ref.id);
				cursor = page.cursor;
			} while (cursor !== undefined);
		}
	}
	return [...found];
}

/** `builtin:people/groups` as the folder and file the records lie in. */
const pathOf = (key: string) => `data/${key.replace(":", ".")}.json`;
const total = (numbers: number[]) => numbers.reduce((sum, n) => sum + n, 0);

export async function exportPerson(
	deps: PersonExportDeps,
	db: PluginDb,
	{
		personId,
		userId,
	}: {
		personId: string;
		/** The account that exports: its language is the last choice before English. */
		userId: string | undefined;
	},
): Promise<PersonExport> {
	const { datasets } = deps;
	const root = await deps.service.getPerson(db, { personId });
	if (root === undefined) throw new PeopleError("not-found");
	if (root.forgotten) throw new PeopleError("forgotten");
	await lock(db);

	// Data keeps the id it was written with, so the people merged into this one count too.
	const rows = await db
		.select({ id: person.id, userId: person.userId, locale: person.locale })
		.from(person)
		.where(
			or(eq(person.id, root.personId), eq(person.mergedInto, root.personId)),
		);
	const subject = {
		person: rows.map((row) => row.id),
		user: rows.flatMap(({ userId }) => (userId === null ? [] : [userId])),
	};
	const localeOf = async (userId: string | undefined) =>
		userId === undefined ? undefined : (await deps.users.get(userId))?.locale;
	const locale =
		rows.find((row) => row.id === root.personId)!.locale ??
		(await localeOf(subject.user[0])) ??
		(await localeOf(userId)) ??
		"en";
	const options = { locale, timeZone: await deps.timeZone() };

	const zip = new ZipFile();
	const add = (path: string, text: string) =>
		zip.addBuffer(Buffer.from(text, "utf8"), path);
	const included: {
		dataset: DatasetInfo;
		records: number;
		others: number;
		internal: number;
	}[] = [];
	const notIncluded: DatasetInfo[] = [];
	const sections: string[] = [];
	for (const dataset of datasets.all()) {
		const ids = await recordIds(datasets, dataset, subject);
		if (ids.length === 0) continue;
		if (!dataset.discloses) {
			notIncluded.push(dataset);
			continue;
		}
		const records: Awaited<ReturnType<typeof datasets.disclose>> = [];
		for (let from = 0; from < ids.length; from += PAGE_SIZE) {
			records.push(
				...(await datasets.disclose(dataset.key, {
					ids: ids.slice(from, from + PAGE_SIZE),
					subject,
					...options,
				})),
			);
		}
		// Whatever went since it was listed is not there any more.
		if (records.length === 0) continue;
		add(
			pathOf(dataset.key),
			JSON.stringify(
				// The summary goes into summary.md; JSON leaves out undefined.
				records.map((record) => ({ ...record, summary: undefined })),
				null,
				2,
			),
		);
		included.push({
			dataset,
			records: records.length,
			others: total(records.map((record) => record.others)),
			internal: total(records.map((record) => record.internal)),
		});
		sections.push(
			`## ${summaryText(dataset.label({}, options))}`,
			...records.map(
				(record) => record.summary ?? summarySection(record.id, []),
			),
		);
	}

	const at = deps.now();
	const others = total(included.map((entry) => entry.others));
	const internal = total(included.map((entry) => entry.internal));
	add(
		"summary.md",
		`${[
			`# ${summaryText(m.export_title({ name: root.displayName }, options))}`,
			summaryText(m.export_intro({ at }, options)),
			...(others > 0
				? [summaryText(m.export_others({ count: others }, options))]
				: []),
			...(internal > 0
				? [summaryText(m.export_internal({ count: internal }, options))]
				: []),
			...sections,
			`## ${summaryText(m.export_not_included({}, options))}`,
			...(notIncluded.length > 0
				? [
						notIncluded
							.map(({ label }) => `- ${summaryText(label({}, options))}`)
							.join("\n"),
					]
				: []),
			summaryText(m.export_not_covered({}, options)),
		].join("\n\n")}\n`,
	);
	add(
		"manifest.json",
		JSON.stringify(
			{
				format: "tingbok-person",
				formatVersion: 1,
				createdAt: at,
				personId: root.personId,
				datasets: included.map(({ dataset, ...counts }) => ({
					key: dataset.key,
					schemaVersion: dataset.schemaVersion,
					path: pathOf(dataset.key),
					...counts,
				})),
				notIncluded: notIncluded.map(({ key }) => key),
			},
			null,
			2,
		),
	);
	zip.end();
	const bytes = await buffer(zip.outputStream);

	await deps.audit(db, {
		action: "person.exported",
		subject: root.personId,
		data: {
			records: Object.fromEntries(
				included.map(({ dataset, records }) => [dataset.key, records]),
			),
			others,
			internal,
			notIncluded: notIncluded.map(({ key }) => key),
		},
	});
	return {
		filename: `${root.personId}.zip`,
		zip: bytes,
		others,
		internal,
		notIncluded: notIncluded.map(({ label }) => label()),
	};
}
