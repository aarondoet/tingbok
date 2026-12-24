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
import { expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import peopleManifest from "../people/manifest.ts";
import { handleClaim, person } from "../people/schema.ts";
import peopleServer from "../people/server.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import { todo, todoOccurrence } from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const ID = "builtin:todos" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const KEY = `${ID}/todos`;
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
	});
	const db = host.db(ID);
	await db.delete(todoOccurrence);
	await db.delete(todo);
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
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-10T00:00:00Z"),
		owners: { person: "P-1", protocol: "r-3", meetingType: "board" },
	};
}

for (const check of datasetChecks({ dataset: KEY, setup })) {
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
