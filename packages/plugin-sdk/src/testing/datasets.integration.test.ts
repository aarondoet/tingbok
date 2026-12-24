import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import { Temporal } from "../time/index.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import manifest from "../../../../tests/fixtures/plugins/example-notes/manifest.ts";
import server, {
	notes,
	stored,
} from "../../../../tests/fixtures/plugins/example-notes/server.ts";
import { type DatasetSeed, datasetChecks } from "./datasets.ts";
import { createTestHost, databaseFromEnv } from "./host.ts";

const NOTES = "example:notes" as PluginId;
const day = (n: number) => Temporal.Instant.from(`2026-12-0${n}T12:00:00Z`);

/*
 * Four notes on two protocols, one without an author: with the cutoff at day 3, n1 and n2 are older; p-1
 * wrote n1 and n3, and r-1 holds n1 and n2.
 */
const SEED = [
	{
		id: "n1",
		author: "p-1",
		protocol: "r-1",
		writtenAt: stored(day(1)),
		title: "One",
	},
	{
		id: "n2",
		author: null,
		protocol: "r-1",
		writtenAt: stored(day(2)),
		title: "Two",
	},
	{
		id: "n3",
		author: "p-1",
		protocol: "r-2",
		writtenAt: stored(day(3)),
		title: "Three",
	},
	{
		id: "n4",
		author: "p-2",
		protocol: "r-2",
		writtenAt: stored(day(4)),
		title: "Four",
	},
];

describe("the dataset checks", () => {
	const database = useTestDatabase();

	/** A fresh host with the notes fixture running and the four notes written. */
	async function setup(
		overrides: Partial<Omit<DatasetSeed, "host">> = {},
	): Promise<DatasetSeed> {
		const host = await createTestHost({
			plugins: [
				{
					manifest,
					server,
					migrations: fileURLToPath(
						new URL(
							"../../../../tests/fixtures/plugins/example-notes/drizzle",
							import.meta.url,
						),
					),
				},
			],
			database: databaseFromEnv((await database).env),
		});
		const db = host.db(NOTES);
		await db.delete(notes);
		await db.insert(notes).values(SEED);
		return {
			host,
			cutoff: day(3),
			owners: { person: "p-1", protocol: "r-1" },
			...overrides,
		};
	}

	for (const name of ["notes", "authorship", "titles"]) {
		for (const check of datasetChecks({ dataset: `${NOTES}/${name}`, setup })) {
			it(check.name, check.run);
		}
	}

	const checkNamed = (checks: ReturnType<typeof datasetChecks>, part: string) =>
		checks.find((check) => check.name.includes(part))!;

	it("names each check after its dataset, and runs purges and imports as the actor given", async () => {
		const checks = datasetChecks({
			dataset: `${NOTES}/notes`,
			setup,
			actor: { kind: "user", id: "u-1" },
		});
		expect(checks.map((check) => check.name)).toEqual([
			"dataset example:notes/notes: lists every record once across pages",
			"dataset example:notes/notes: lists only the records older than an instant",
			"dataset example:notes/notes: lists only an owner's records, for each owner kind",
			"dataset example:notes/notes: exports every listed record, against its schema",
			"dataset example:notes/notes: discloses an owner's records without naming anyone else",
			"dataset example:notes/notes: a dry-run purge changes nothing and reports the real run",
			"dataset example:notes/notes: purging applies its effect, and again changes nothing",
			"dataset example:notes/notes: a dry-run import changes nothing and reports the real run",
			"dataset example:notes/notes: an export imports back as it was, and again changes nothing",
		]);
		await checkNamed(checks, "imports back").run();
	});

	it("catches an import that refuses the records it exported, while its dry run still matches", async () => {
		const checks = datasetChecks({ dataset: `${NOTES}/broken-import`, setup });
		await checkNamed(checks, "dry-run import").run();
		await expect(checkNamed(checks, "imports back").run()).rejects.toThrow(
			"the exported records import without errors",
		);
	});

	it("reports an invalid imported record with the SDK's reason, whose text in the testkit is its key", async () => {
		const { host } = await setup();
		try {
			const report = await host.datasets.import(`${NOTES}/titles`, {
				schemaVersion: 1,
				records: [
					{ id: "n1", at: day(1), owners: {}, data: { title: "" } },
					{ id: "n1", at: day(1), owners: {}, data: { title: "One" } },
					{ id: "n1", at: day(1), owners: {}, data: { title: "One" } },
				],
				actor: { kind: "system" },
			});
			expect(report.unchanged).toEqual(["n1"]);
			const [invalid, duplicate] = report.errors;
			expect(invalid!.reason()).toBe("ui_dataset_record_invalid");
			expect(duplicate!.reason.parts()).toEqual([
				"ui_dataset_record_duplicate",
			]);
		} finally {
			await host.close();
		}
	});

	it("catches a dataset that answers the same cursor again", async () => {
		const checks = datasetChecks({ dataset: `${NOTES}/broken-paging`, setup });
		await expect(checkNamed(checks, "once across pages").run()).rejects.toThrow(
			"answers the same cursor twice",
		);
	});

	it("catches a disclosure that names another person", async () => {
		const checks = datasetChecks({
			dataset: `${NOTES}/broken-disclosure`,
			setup,
		});
		await expect(
			checkNamed(checks, "without naming anyone else").run(),
		).rejects.toThrow("the disclosed record n1 names the person p-2");
	});

	it("needs a setup that names an owner of each kind and spreads the records around the cutoff", async () => {
		const noOwners = datasetChecks({
			dataset: `${NOTES}/notes`,
			setup: () => setup({ owners: {} }),
		});
		await expect(checkNamed(noOwners, "owner's records").run()).rejects.toThrow(
			"names an owner of the kind person",
		);
		const early = datasetChecks({
			dataset: `${NOTES}/notes`,
			setup: () => setup({ cutoff: day(1) }),
		});
		await expect(checkNamed(early, "older than").run()).rejects.toThrow(
			"records older than the cutoff and records not",
		);
	});

	it("fails for a dataset no running plugin registered, and closes the host all the same", async () => {
		let close: ReturnType<typeof vi.spyOn> | undefined;
		const checks = datasetChecks({
			dataset: `${NOTES}/missing`,
			setup: async () => {
				const seed = await setup();
				close = vi.spyOn(seed.host, "close");
				return seed;
			},
		});
		await expect(checks[0]!.run()).rejects.toThrow(
			"is registered by a running plugin",
		);
		expect(close).toHaveBeenCalledTimes(1);
	});
});
