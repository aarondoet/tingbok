/*
 * The checks a dataset passes (`ctx.datasets`, ADR 0072). `datasetChecks` returns named checks that a
 * plugin's test file runs, one per dataset:
 *
 * ```ts
 * for (const check of datasetChecks({ dataset: "example:notes/notes", setup })) it(check.name, check.run);
 * ```
 *
 * `setup` builds a fresh host for each check, with the plugin running and its records written (the check
 * closes the host). The records must be spread so that the filters have something to separate: some
 * older than `cutoff` and some not, and for each owner kind the dataset declares, an owner in `owners` that
 * owns some of the records but not all. The checks call the dataset through the runner the app uses, so
 * every answer is also checked against the query and the schema.
 */
import assert from "node:assert/strict";
import {
	DATASET_OWNER_KINDS,
	type DatasetActor,
	type DatasetOwnerKind,
	type DatasetOwners,
	type DatasetQuery,
	type DatasetRecord,
	type DatasetRef,
} from "../plugin/datasets.ts";
import type { DatasetInfo, DatasetRunner } from "../runtime/datasets.ts";
import { Temporal } from "../time/index.ts";
import type { ConformanceCheck } from "./conformance.ts";
import type { TestHost } from "./host.ts";

/** What `setup` answers for one check. */
export interface DatasetSeed {
	/** A fresh host with the plugin running and the records written; the check closes it. */
	host: TestHost;
	/** An instant with some records older than it and some not. */
	cutoff: Temporal.Instant;
	/** For each owner kind the dataset declares, an owner of some records but not all. */
	owners: Partial<Record<DatasetOwnerKind, string>>;
}

export interface DatasetCheckOptions {
	/** The dataset's key, `<plugin>/<name>`. */
	dataset: string;
	/** Builds a fresh host with seeded records; called once per check. */
	setup(): Promise<DatasetSeed>;
	/** The actor purges and imports run for; the system by default. */
	actor?: DatasetActor;
}

/** The checks of one dataset; the purge and import checks only when the dataset supports them. */
export function datasetChecks(
	options: DatasetCheckOptions,
): ConformanceCheck[] {
	const { dataset: key, setup } = options;
	const actor = options.actor ?? { kind: "system" };
	const named = (name: string, run: (seed: Seeded) => Promise<void>) => ({
		name: `dataset ${key}: ${name}`,
		run: () => withSeed(setup, key, run),
	});
	return [
		named("lists every record once across pages", async ({ runner }) => {
			const one = await walk(runner, key, {}, 1);
			const all = await walk(runner, key, {});
			assert.ok(all.length >= 2, "the setup writes at least two records");
			assert.equal(
				new Set(one.map((ref) => ref.id)).size,
				one.length,
				"pages of one reference repeat no record",
			);
			assert.deepEqual(
				ids(one),
				ids(all),
				"pages of one reference list every record",
			);
		}),
		named("lists only the records older than an instant", async (seed) => {
			const all = await walk(seed.runner, key, {});
			const expected = all.filter(
				(ref) => Temporal.Instant.compare(ref.at, seed.cutoff) < 0,
			);
			assertSubset(expected, all, "older than the cutoff");
			const listed = await walk(seed.runner, key, { olderThan: seed.cutoff });
			assert.deepEqual(
				ids(listed),
				ids(expected),
				"olderThan lists every older record",
			);
		}),
		named(
			"lists only an owner's records, for each owner kind",
			async (seed) => {
				const all = await walk(seed.runner, key, {});
				for (const kind of seed.info.owners) {
					const id = seed.owners[kind];
					assert.ok(
						id !== undefined,
						`the setup names an owner of the kind ${kind}`,
					);
					const expected = all.filter((ref) => ref.owners[kind]?.includes(id));
					assertSubset(expected, all, `owned by the ${kind} ${id}`);
					const listed = await walk(seed.runner, key, { owner: { kind, id } });
					assert.deepEqual(
						ids(listed),
						ids(expected),
						`the ${kind} lists every record it owns`,
					);
				}
			},
		),
		named(
			"exports every listed record, against its schema",
			async ({ runner }) => {
				const all = await walk(runner, key, {});
				const records = await runner.export(key, ids(all));
				assert.deepEqual(
					ids(records),
					ids(all),
					"every listed record is exported",
				);
				assert.deepEqual(
					await runner.export(key, ["dataset-check-missing-id"]),
					[],
					"an unknown id is left out",
				);
			},
		),
		named(
			"discloses an owner's records without naming anyone else",
			async ({ runner, info, owners }) => {
				if (!info.discloses) return;
				const all = await walk(runner, key, {});
				for (const kind of ["person", "user"] as const) {
					const id = owners[kind];
					if (id === undefined) continue;
					const own = all.filter((ref) => ref.owners[kind]?.includes(id));
					const disclosed = await runner.disclose(key, {
						ids: ids(all),
						subject: { [kind]: [id] },
						actor,
						locale: "en",
						timeZone: "UTC",
					});
					assert.deepEqual(
						ids(disclosed),
						ids(own),
						`every record of the ${kind} ${id} is disclosed, and no other`,
					);
					const others = new Set(all.flatMap((ref) => ref.owners[kind] ?? []));
					others.delete(id);
					for (const { id: record, data } of disclosed) {
						const named = textsIn(data).find((text) => others.has(text));
						assert.equal(
							named,
							undefined,
							`the disclosed record ${record} names the ${kind} ${named}`,
						);
					}
				}
			},
		),
		...purgeChecks(named, key, actor),
		...importChecks(named, key, actor),
	];
}

/** The seed of one check, with the runner and what the dataset declares. */
type Seeded = DatasetSeed & { runner: DatasetRunner; info: DatasetInfo };

type Named = (
	name: string,
	run: (seed: Seeded) => Promise<void>,
) => ConformanceCheck;

/** The purge checks: they skip themselves when the dataset has no purge. */
function purgeChecks(named: Named, key: string, actor: DatasetActor) {
	return [
		named(
			"a dry-run purge changes nothing and reports the real run",
			async (seed) => {
				if (seed.info.purge === undefined) return;
				const { runner } = seed;
				const older = ids(await walk(runner, key, { olderThan: seed.cutoff }));
				const before = await snapshot(runner, key);
				const dry = await runner.purge(key, {
					ids: older,
					actor,
					dryRun: true,
				});
				assert.deepEqual(
					await snapshot(runner, key),
					before,
					"a dry run changes nothing",
				);
				const real = await runner.purge(key, { ids: older, actor });
				assert.ok(real.length > 0, "the purge changes the older records");
				assert.deepEqual(
					sorted(dry),
					sorted(real),
					"the dry run reports the real run",
				);
			},
		),
		named(
			"purging applies its effect, and again changes nothing",
			async (seed) => {
				const effect = seed.info.purge;
				if (effect === undefined) return;
				const { runner } = seed;
				const older = await walk(runner, key, { olderThan: seed.cutoff });
				const purged = await runner.purge(key, { ids: ids(older), actor });
				assert.deepEqual(
					sorted(purged),
					ids(older),
					"every older record is purged",
				);
				const left = new Set(ids(await walk(runner, key, {})));
				for (const ref of older) {
					if (effect === "delete") {
						assert.ok(
							!left.has(ref.id),
							`the deleted record ${ref.id} is not listed`,
						);
					}
					for (const person of ref.owners.person ?? []) {
						const owned = await walk(runner, key, {
							owner: { kind: "person", id: person },
						});
						assert.ok(
							!owned.some((other) => other.id === ref.id),
							`the purged record ${ref.id} is not listed for the person ${person}`,
						);
					}
				}
				assert.deepEqual(
					await runner.purge(key, { ids: ids(older), actor }),
					[],
					"a second purge changes nothing",
				);
			},
		),
	];
}

/** The import checks: they skip themselves when the dataset has no import. */
function importChecks(named: Named, key: string, actor: DatasetActor) {
	/** Exports everything and, when the dataset can delete, deletes it, so the import has to create it again. */
	async function exported(seed: Seeded) {
		const { runner, info } = seed;
		const records = await runner.export(key, ids(await walk(runner, key, {})));
		if (info.purge === "delete") {
			await runner.purge(key, { ids: ids(records), actor });
		}
		return records;
	}
	const importOf = (
		seed: Seeded,
		records: readonly DatasetRecord[],
		dryRun = false,
	) =>
		seed.runner.import(key, {
			schemaVersion: seed.info.schemaVersion,
			records,
			actor,
			dryRun,
		});
	return [
		named(
			"a dry-run import changes nothing and reports the real run",
			async (seed) => {
				if (!seed.info.importable) return;
				const records = await exported(seed);
				const before = await snapshot(seed.runner, key);
				const dry = await importOf(seed, records, true);
				assert.deepEqual(
					await snapshot(seed.runner, key),
					before,
					"a dry run changes nothing",
				);
				const real = await importOf(seed, records);
				assert.deepEqual(
					normalReport(dry),
					normalReport(real),
					"the dry run reports the real run",
				);
			},
		),
		named(
			"an export imports back as it was, and again changes nothing",
			async (seed) => {
				if (!seed.info.importable) return;
				const records = await exported(seed);
				const first = await importOf(seed, records);
				assert.deepEqual(
					first.errors,
					[],
					"the exported records import without errors",
				);
				assert.deepEqual(
					sorted([...first.created, ...first.updated, ...first.unchanged]),
					ids(records),
					"every exported record is reported",
				);
				assert.deepEqual(
					await snapshot(seed.runner, key),
					normalRecords(records),
					"the import gives back the exported records",
				);
				const second = await importOf(seed, records);
				assert.deepEqual(
					normalReport(second),
					{ created: [], updated: [], unchanged: ids(records), errors: [] },
					"a second import reports every record unchanged",
				);
			},
		),
	];
}

/** Every text in a JSON value, at any depth. */
function textsIn(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (typeof value !== "object" || value === null) return [];
	return Object.values(value).flatMap(textsIn);
}

/** Runs one check on a fresh seed and closes its host afterwards. */
async function withSeed(
	setup: () => Promise<DatasetSeed>,
	key: string,
	run: (seed: Seeded) => Promise<void>,
): Promise<void> {
	const seed = await setup();
	try {
		const runner = seed.host.datasets;
		const info = runner.all().find((entry) => entry.key === key);
		assert.ok(
			info !== undefined,
			`the dataset ${key} is registered by a running plugin`,
		);
		await run({ ...seed, runner, info });
	} finally {
		await seed.host.close();
	}
}

/** Every reference a query lists, following the cursor page by page. */
async function walk(
	runner: DatasetRunner,
	key: string,
	query: Omit<DatasetQuery, "limit" | "cursor">,
	limit = 1000,
): Promise<DatasetRef[]> {
	const refs: DatasetRef[] = [];
	const seen = new Set<string>();
	let cursor: string | undefined;
	do {
		const answer = await runner.list(key, {
			...query,
			limit,
			...(cursor !== undefined ? { cursor } : {}),
		});
		refs.push(...answer.refs);
		cursor = answer.cursor;
		assert.ok(
			cursor === undefined || !seen.has(cursor),
			`the dataset ${key} answers the same cursor twice`,
		);
		if (cursor !== undefined) seen.add(cursor);
	} while (cursor !== undefined);
	return refs;
}

/** Every record of the dataset, comparable with `deepEqual`. */
async function snapshot(runner: DatasetRunner, key: string) {
	return normalRecords(
		await runner.export(key, ids(await walk(runner, key, {}))),
	);
}

/** Records by id, their instants as text and their owners sorted, so two exports compare equal. */
function normalRecords(records: readonly DatasetRecord[]) {
	return [...records]
		.sort((a, b) => a.id.localeCompare(b.id))
		.map((record) => ({
			id: record.id,
			at: record.at.toString(),
			createdAt: record.createdAt?.toString(),
			updatedAt: record.updatedAt?.toString(),
			owners: normalOwners(record.owners),
			data: record.data,
		}));
}

/** The owners in the fixed order of the kinds, each list sorted, without empty lists. */
function normalOwners(owners: DatasetOwners): Record<string, string[]> {
	const normal: Record<string, string[]> = {};
	for (const kind of DATASET_OWNER_KINDS) {
		const list = owners[kind];
		if (list?.length) normal[kind] = sorted(list);
	}
	return normal;
}

function normalReport(report: Awaited<ReturnType<DatasetRunner["import"]>>) {
	return {
		created: sorted(report.created),
		updated: sorted(report.updated),
		unchanged: sorted(report.unchanged),
		errors: [...report.errors]
			.map((error) => ({ id: error.id, reason: error.reason.key }))
			.sort((a, b) => a.id.localeCompare(b.id)),
	};
}

/** The part is not empty and not everything, so a filter has something to separate. */
function assertSubset(
	part: readonly DatasetRef[],
	all: readonly DatasetRef[],
	what: string,
) {
	assert.ok(
		part.length > 0 && part.length < all.length,
		`the setup writes records ${what} and records not`,
	);
}

const ids = (items: readonly { id: string }[]) =>
	sorted(items.map((item) => item.id));

const sorted = (values: readonly string[]) => [...values].sort();
