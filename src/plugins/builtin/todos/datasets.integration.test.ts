import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	type DatasetSeed,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import peopleManifest from "../people/manifest.ts";
import { handleClaim, person } from "../people/schema.ts";
import peopleServer from "../people/server.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import {
	todo,
	todoAppearance,
	todoChange,
	todoOccurrence,
	todoProtocol,
} from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const ID = "builtin:todos" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const KEY = `${ID}/todos`;
const CHANGES = `${ID}/changes`;
const database = await useTestDatabase();
const migrationsOf = (path: string) =>
	fileURLToPath(new URL(path, import.meta.url));
const own: TestPlugin = {
	manifest: manifest as never,
	server: server as never,
	migrations: migrationsOf("./drizzle"),
};
const people: TestPlugin = {
	manifest: peopleManifest as never,
	server: peopleServer as never,
	migrations: migrationsOf("../people/drizzle"),
};

/** Two todos: the older one was Ada's first and then the group's; the newer one names nobody known. */
async function setup(plugins = [people, own]): Promise<DatasetSeed> {
	const host = await createTestHost({
		plugins,
		database: databaseFromEnv(database.env),
		protocols: ["r-1", "r-2", "r-3"].map((id) => ({
			id,
			slug: id,
			typeId: "board",
			date: "2026-12-01",
			status: "published" as const,
			publicText: "",
			internalText: "",
		})),
	});
	const db = host.db(ID);
	await db.delete(todoOccurrence);
	await db.delete(todo);
	await db.delete(todoAppearance);
	await db.delete(todoProtocol);
	await db.delete(todoChange);
	if (plugins.includes(people)) {
		const registry = host.db(PEOPLE);
		await registry.delete(handleClaim);
		await registry.delete(person);
		await registry.insert(person).values({
			id: "P-1",
			handle: "ada",
			displayName: "Ada",
			kind: "contact",
			createdBy: "u",
		});
		await registry
			.insert(handleClaim)
			.values({ handle: "ada", ownerKind: "person", ownerId: "P-1" });
	}
	const base = {
		draft: false,
		tags: [],
		body: "Text",
		status: "open",
		access: "public",
	};
	await db.insert(todo).values([
		{
			...base,
			id: "T-1",
			typeId: "board",
			originProtocolId: "r-1",
			createdOn: "2026-12-01",
			assignees: ["nobody"],
		},
		{
			...base,
			id: "T-2",
			typeId: "staff",
			originProtocolId: "r-2",
			createdOn: "2026-12-20T19:00:00",
			assignees: ["nobody"],
		},
	]);
	await db.insert(todoProtocol).values(
		["r-1", "r-2", "r-3"].map((protocolId, index) => ({
			protocolId,
			typeId: "board",
			startsAt: `2026-12-0${index + 1}T18:00:00`,
			draft: false,
		})),
	);
	await db.insert(todoOccurrence).values([
		{
			protocolId: "r-1",
			position: 0,
			todoId: "T-1",
			access: "public",
			assignees: ["@ada"],
		},
		{ protocolId: "r-2", position: 0, todoId: "T-2", access: "public" },
		{ protocolId: "r-3", position: 0, todoId: "T-1", access: "public" },
	]);
	await db.insert(todoAppearance).values(
		["T-1", "T-2", "T-1"].map((todoId, index) => ({
			protocolId: `r-${index + 1}`,
			position: 0,
			todoId,
			kind: "occurrence",
			access: "public",
			agendaIndex: 0,
		})),
	);
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-10T00:00:00Z"),
		owners: { person: "P-1", protocol: "r-3", meetingType: "board" },
	};
}

/** The same with changes made outside of the protocols: by two users and a plugin, one of a todo that is gone. */
async function setupChanges(): Promise<DatasetSeed> {
	const seed = await setup();
	await seed.host
		.db(ID)
		.insert(todoChange)
		.values([
			{
				id: "c-1",
				todoId: "T-1",
				at: "2026-12-05T10:00:00.000Z",
				values: { assignees: ["ada", "max"], waiting: "the offer" },
				protocolId: "r-3",
				access: "public",
				userId: "u-ada",
			},
			{
				id: "c-2",
				todoId: "T-2",
				at: "2026-12-21T10:00:00.000Z",
				values: { status: "resolved", due: null },
				protocolId: "r-2",
				access: "public",
				userId: "u-ada",
				pluginId: "example:bot",
			},
			{
				id: "c-3",
				todoId: "T-3",
				at: "2026-12-10T00:00:00.000Z",
				values: { tags: ["hall"] },
				protocolId: "r-3",
				access: "internal",
				userId: "u-max",
			},
			{
				id: "c-4",
				todoId: "T-2",
				at: "2026-12-22T10:00:00.000Z",
				values: { status: "open" },
				protocolId: "r-2",
				access: "public",
				pluginId: "example:bot",
			},
		]);
	return {
		...seed,
		owners: { user: "u-ada", protocol: "r-3", meetingType: "board" },
	};
}

for (const check of [
	...datasetChecks({ dataset: KEY, setup }),
	...datasetChecks({ dataset: CHANGES, setup: setupChanges }),
]) {
	it(check.name, check.run);
}

it("belongs to the people its earlier occurrences name, and stays out of the instance export", async () => {
	const { host } = await setup();
	try {
		const [record] = await host.datasets.export(KEY, ["T-1"]);
		expect(record!.owners).toEqual({
			protocol: ["r-1", "r-3"],
			meetingType: ["board"],
			person: ["P-1"],
		});
		expect(
			host.datasets.all().find((entry) => entry.key === KEY),
		).toMatchObject({ bulkExport: false });
	} finally {
		await host.close();
	}
});

it("names no people without the people plugin", async () => {
	const { host } = await setup([own]);
	try {
		expect(
			(await host.datasets.export(KEY, ["T-1"]))[0]!.owners.person,
		).toEqual([]);
	} finally {
		await host.close();
	}
});

describe("the disclosure of a todo", () => {
	const user = { kind: "user", id: "u-1" } as const;
	const system = { kind: "system" } as const;

	/** T-1 as Ada gets it, after its occurrences were replaced by these. */
	async function disclosed(
		occurrences: {
			access: string;
			assignees?: string[];
			body?: string;
			due?: string;
			tags?: string[];
		}[],
		actor: { kind: "user" | "system" | "anonymous"; id?: string } = user,
	) {
		const { host } = await setup();
		try {
			const db = host.db(ID);
			await db.delete(todoOccurrence);
			await db.delete(todoAppearance);
			await db.insert(todoOccurrence).values(
				occurrences.map((values, index) => ({
					protocolId: `r-${index + 1}`,
					position: 0,
					todoId: "T-1",
					...values,
				})),
			);
			await db.insert(todoAppearance).values(
				occurrences.map(({ access }, index) => ({
					protocolId: `r-${index + 1}`,
					position: 0,
					todoId: "T-1",
					kind: "occurrence",
					access,
					agendaIndex: 0,
				})),
			);
			const [record] = await host.as(actor, () =>
				host.datasets.disclose(KEY, {
					ids: ["T-1"],
					subject: { person: ["P-1"] },
					locale: "en",
					timeZone: "UTC",
				}),
			);
			return record!;
		} finally {
			await host.close();
		}
	}

	it("keeps the person and removes the others", async () => {
		const record = await disclosed([
			{
				access: "public",
				assignees: ["ada", "max", "nobody"],
				body: "Order chairs",
				due: "2026-12-20",
				tags: ["hall"],
			},
		]);
		expect(record).toMatchObject({
			others: 2,
			internal: 0,
			owners: { person: ["P-1"] },
			data: {
				assignees: ["ada"],
				body: "Order chairs",
				status: "open",
				due: "2026-12-20",
			},
		});
		expect(record.summary).toContain("Order chairs");
		expect(record.summary).toContain("hall");
		expect(record.summary).toContain("export\\_due");
	});

	it("gives the state the exporting user may read", async () => {
		const occurrences = [
			{ access: "internal", assignees: ["ada"], body: "SECRET" },
			{ access: "public", body: "Public text" },
		];
		const partly = await disclosed(occurrences);
		expect(partly).toMatchObject({
			internal: 1,
			data: { body: "Public text" },
		});
		expect(JSON.stringify(partly)).not.toContain("SECRET");
		const whole = await disclosed(occurrences, system);
		expect(whole).toMatchObject({ internal: 0, data: { body: "Public text" } });
	});

	it("leaves the text out when the exporting user may not read it", async () => {
		const occurrences = [
			{ access: "internal", assignees: ["ada", "max"], body: "SECRET" },
		];
		const record = await disclosed(occurrences);
		expect(record).toMatchObject({
			others: 0,
			internal: 1,
			data: { status: null, assignees: [], tags: [], body: null },
		});
		expect(JSON.stringify(record)).not.toContain("SECRET");
		expect(record.summary).toContain("export\\_withheld");
	});
});

describe("the changes made outside of the protocols", () => {
	const user = { kind: "user", id: "u-1" } as const;

	it("make a todo belong to the people they name", async () => {
		const { host } = await setup();
		try {
			await host
				.db(ID)
				.insert(todoChange)
				.values({
					id: "c-1",
					todoId: "T-2",
					at: "2026-12-21T10:00:00.000Z",
					values: { assignees: ["ada"] },
					protocolId: "r-2",
					access: "public",
				});
			const [record] = await host.datasets.export(KEY, ["T-2"]);
			expect(record!.owners.person).toEqual(["P-1"]);
		} finally {
			await host.close();
		}
	});

	it("are in the instance export with who made them, also of a todo that is gone", async () => {
		const { host } = await setupChanges();
		try {
			expect(
				host.datasets.all().find((entry) => entry.key === CHANGES),
			).toMatchObject({ bulkExport: true });
			const records = await host.datasets.export(CHANGES, [
				"c-1",
				"c-2",
				"c-3",
				"c-4",
			]);
			expect(
				records
					.map(({ id, owners, data }) => [id, owners, data])
					.sort(([a], [b]) => String(a).localeCompare(String(b))),
			).toEqual([
				[
					"c-1",
					{ user: ["u-ada"], protocol: ["r-3"], meetingType: ["board"] },
					{
						todoId: "T-1",
						protocolId: "r-3",
						access: "public",
						userId: "u-ada",
						pluginId: null,
						values: { assignees: ["ada", "max"], waiting: "the offer" },
					},
				],
				[
					"c-2",
					{ user: ["u-ada"], protocol: ["r-2"], meetingType: ["staff"] },
					expect.objectContaining({
						pluginId: "example:bot",
						values: { status: "resolved", due: null },
					}),
				],
				[
					"c-3",
					{ user: ["u-max"], protocol: ["r-3"], meetingType: [] },
					expect.anything(),
				],
				[
					"c-4",
					{ user: [], protocol: ["r-2"], meetingType: ["staff"] },
					expect.objectContaining({ userId: null }),
				],
			]);
			expect(await host.datasets.titles(CHANGES, ["c-3"])).toEqual(
				new Map([["c-3", "T-3"]]),
			);
			// The age is compared to the millisecond the column holds.
			const older = async (instant: string) =>
				(
					await host.datasets.list(CHANGES, {
						limit: 10,
						olderThan: Temporal.Instant.from(instant),
					})
				).refs.map((ref) => ref.id);
			expect(await older("2026-12-10T00:00:00Z")).toEqual(["c-1"]);
			expect(await older("2026-12-10T00:00:00.0005Z")).toEqual(["c-1", "c-3"]);
		} finally {
			await host.close();
		}
	});

	it("are disclosed without other people, and without what the exporting user may not read", async () => {
		const { host } = await setupChanges();
		try {
			const disclose = (ids: string[]) =>
				host.as(user, () =>
					host.datasets.disclose(CHANGES, {
						ids,
						subject: { person: ["P-1"], user: ["u-ada", "u-max"] },
						locale: "en",
						timeZone: "UTC",
					}),
				);
			expect(await disclose(["c-1", "c-3"])).toEqual([
				expect.objectContaining({
					id: "c-1",
					others: 1,
					internal: 0,
					data: expect.objectContaining({
						values: { assignees: ["ada"], waiting: "the offer" },
					}),
				}),
				expect.objectContaining({
					id: "c-3",
					others: 0,
					internal: 1,
					data: expect.objectContaining({ values: {} }),
				}),
			]);
			expect((await disclose(["c-2"]))[0]).toMatchObject({
				others: 0,
				internal: 0,
				data: { values: { status: "resolved", due: null } },
			});
			// The todo of a change nobody may read says that something is left out.
			await host
				.db(ID)
				.insert(todoChange)
				.values({
					id: "c-5",
					todoId: "T-1",
					at: "2026-12-22T10:00:00.000Z",
					values: { waiting: "SECRET" },
					protocolId: "r-3",
					access: "internal",
				});
			const [todoRecord] = await host.as(user, () =>
				host.datasets.disclose(KEY, {
					ids: ["T-1"],
					subject: { person: ["P-1"] },
					locale: "en",
					timeZone: "UTC",
				}),
			);
			expect(todoRecord).toMatchObject({ internal: 1 });
			expect(JSON.stringify(todoRecord)).not.toContain("SECRET");
		} finally {
			await host.close();
		}
	});
});
