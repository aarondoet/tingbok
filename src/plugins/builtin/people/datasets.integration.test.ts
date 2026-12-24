import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	type DatasetSeed,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import {
	handleClaim,
	peopleGroup,
	peopleGroupMember,
	person,
} from "./schema.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);

const ID = "builtin:people" as PluginId;
const database = await useTestDatabase();
const day = (n: number) => Temporal.Instant.from(`2026-12-0${n}T12:00:00Z`);

/** Three people and two groups: with the cutoff at day 3, one of each kind is older. */
async function setup(): Promise<DatasetSeed> {
	const host = await createTestHost({
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
	});
	const db = host.db(ID);
	await db.delete(peopleGroupMember);
	await db.delete(peopleGroup);
	await db.delete(handleClaim);
	await db.delete(person);
	const base = { kind: "guest" as const, createdBy: "system" };
	await db.insert(person).values([
		{ ...base, id: "P-1", displayName: "Ada", createdAt: day(1) },
		// Created early, archived late: its age counts from the archiving.
		{
			...base,
			id: "P-2",
			displayName: "Max",
			createdAt: day(1),
			archivedAt: day(4),
		},
		{
			...base,
			id: "P-3",
			displayName: "Eve",
			createdAt: day(1),
			archivedAt: day(2),
		},
	]);
	await db.insert(peopleGroup).values([
		{
			id: "g-1",
			handle: "board",
			displayName: "Board",
			createdBy: "u",
			createdAt: day(1),
		},
		{
			id: "g-2",
			handle: "staff",
			displayName: "Staff",
			createdBy: "u",
			createdAt: day(4),
		},
	]);
	await db.insert(peopleGroupMember).values([
		{ groupId: "g-1", personId: "P-1", role: "Chair", position: 1, weight: 3 },
		{ groupId: "g-1", personId: "P-2", position: 0 },
		{ groupId: "g-2", personId: "P-2" },
	]);
	return { host, cutoff: day(3), owners: { person: "P-1" } };
}

for (const name of ["people", "groups"]) {
	for (const check of datasetChecks({ dataset: `${ID}/${name}`, setup })) {
		it(check.name, check.run);
	}
}

it("exports a group with its members in order, and an archived person", async () => {
	const { host } = await setup();
	try {
		const [group] = await host.datasets.export(`${ID}/groups`, ["g-1"]);
		expect(group).toMatchObject({
			owners: { person: ["P-2", "P-1"] },
			data: {
				handle: "board",
				members: [
					{ personId: "P-2", role: null, position: 0, weight: null },
					{ personId: "P-1", role: "Chair", position: 1, weight: 3 },
				],
			},
		});
		const [max] = await host.datasets.export(`${ID}/people`, ["P-2"]);
		expect(max).toMatchObject({
			data: {
				displayName: "Max",
				archivedAt: day(4).toString(),
				forgottenAt: null,
			},
		});
	} finally {
		await host.close();
	}
});

it("forgets only archived people and guests without a handle, with the records merged into them", async () => {
	const { host } = await setup();
	try {
		const db = host.db(ID);
		const base = {
			displayName: "Name",
			email: "x@example.org",
			createdBy: "u",
		};
		await db.insert(person).values([
			{ ...base, id: "P-10", kind: "member", userId: "u-10" },
			{ ...base, id: "P-11", kind: "guest", handle: "guest" },
			{ ...base, id: "P-12", kind: "contact" },
			{ ...base, id: "P-13", kind: "contact", archivedAt: day(1) },
			{ ...base, id: "P-14", kind: "contact", mergedInto: "P-13" },
		]);
		const ids = ["P-10", "P-11", "P-12", "P-13", "P-14", "P-99"];
		expect(await host.datasets.titles(`${ID}/people`, ["P-13"])).toEqual(
			new Map([["P-13", "Name"]]),
		);
		expect(
			await host.datasets.purge(`${ID}/people`, {
				ids,
				actor: { kind: "system" },
			}),
		).toEqual(["P-13"]);
		const rows = await db.select().from(person);
		const cleared = rows.filter((row) => row.forgottenAt !== null);
		expect(cleared.map((row) => row.id).sort()).toEqual(["P-13", "P-14"]);
		for (const row of cleared) {
			expect(row).toMatchObject({ displayName: row.id, email: null });
		}
		expect(
			(await host.datasets.export(`${ID}/people`, ["P-13"]))[0]!.owners,
		).toEqual({});
	} finally {
		await host.close();
	}
});
