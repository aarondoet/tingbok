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
import { approval, meeting } from "./schema.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const ID = "builtin:meetings" as PluginId;
const database = await useTestDatabase();
const protocolOn = (id: string, date: string) => ({
	id,
	slug: id,
	typeId: "board",
	date,
	status: "published" as const,
	publicText: "",
	internalText: "",
});

/** Two meetings and two approvals on both sides of the cutoff, and an approval whose protocol is gone. */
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
		protocols: [
			protocolOn("r-1", "2026-12-01"),
			protocolOn("r-2", "2026-12-20"),
		],
	});
	const db = host.db(ID);
	await db.delete(meeting);
	await db.delete(approval);
	await db.insert(meeting).values([
		{
			id: "N-1",
			sourceProtocolId: "r-1",
			typeId: "board",
			plannedProtocolId: "r-2",
			date: "2026-12-05 19:00",
			title: "Budget",
		},
		{ id: "N-2", sourceProtocolId: "r-2", typeId: "staff", date: "2027-01-10" },
	]);
	await db.insert(approval).values([
		{
			protocolId: "r-1",
			kind: "meeting",
			approvedOn: "2026-12-20",
			textHash: "h",
		},
		{ protocolId: "r-2", motionId: "M-1" },
		{ protocolId: "r-gone", motionId: "M-2" },
	]);
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-10T00:00:00Z"),
		owners: { protocol: "r-1", meetingType: "board" },
	};
}

for (const name of ["meetings", "approvals"]) {
	for (const check of datasetChecks({ dataset: `${ID}/${name}`, setup })) {
		it(check.name, check.run);
	}
}

it("exports a meeting with both protocols, and no approval of a deleted protocol", async () => {
	const { host } = await setup();
	try {
		expect(await host.datasets.export(`${ID}/meetings`, ["N-1"])).toMatchObject(
			[
				{
					owners: { protocol: ["r-1", "r-2"], meetingType: ["board"] },
					data: { date: "2026-12-05 19:00", title: "Budget", url: null },
				},
			],
		);
		expect(
			(await host.datasets.export(`${ID}/approvals`, ["r-1", "r-gone"])).map(
				(record) => record.id,
			),
		).toEqual(["r-1"]);
	} finally {
		await host.close();
	}
});
