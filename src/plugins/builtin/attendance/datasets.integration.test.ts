import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	type DatasetSeed,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import peopleManifest from "../people/manifest.ts";
import { handleClaim, person } from "../people/schema.ts";
import peopleServer from "../people/server.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import { attendance } from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

const ID = "builtin:attendance" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const KEY = `${ID}/attendance`;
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
const protocolOn = (id: string, typeId: string, date: string) => ({
	id,
	slug: id,
	typeId,
	date,
	status: "published" as const,
	publicText: "",
	internalText: "",
});

/** Attendees of two protocols on both sides of the cutoff, and one of a protocol that is gone. */
async function setup(): Promise<DatasetSeed> {
	const host = await createTestHost({
		plugins: [people, own],
		database: databaseFromEnv(database.env),
		protocols: [
			protocolOn("r-1", "board", "2026-12-01"),
			protocolOn("r-2", "staff", "2026-12-20"),
		],
	});
	await host.db(PEOPLE).delete(handleClaim);
	await host.db(PEOPLE).delete(person);
	const db = host.db(ID);
	await db.delete(attendance);
	const row = (protocolId: string, position: number, personId: string) => ({
		protocolId,
		position,
		personId,
		displayName: personId,
	});
	await db
		.insert(attendance)
		.values([
			{ ...row("r-1", 0, "P-2"), proxyFor: ["P-1"] },
			row("r-1", 1, "P-3"),
			row("r-2", 0, "P-2"),
			row("r-gone", 0, "P-1"),
		]);
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-10T00:00:00Z"),
		owners: { person: "P-1", protocol: "r-1", meetingType: "board" },
	};
}

for (const check of datasetChecks({ dataset: KEY, setup })) {
	it(check.name, check.run);
}

it("belongs to the attendee and to whom they held a proxy for", async () => {
	const { host } = await setup();
	try {
		expect(
			await host.datasets.export(KEY, ["r-1/0", "r-gone/0"]),
		).toMatchObject([
			{
				id: "r-1/0",
				owners: {
					protocol: ["r-1"],
					meetingType: ["board"],
					person: ["P-2", "P-1"],
				},
				data: { proxyFor: ["P-1"], role: null },
			},
		]);
	} finally {
		await host.close();
	}
});

it("tells attendees and the represented about themselves alone", async () => {
	const { host } = await setup();
	try {
		const db = host.db(ID);
		await db
			.update(attendance)
			.set({
				role: "chair",
				fromTime: "18:00",
				weight: 3,
				proxyFor: ["P-1", "P-3"],
			})
			.where(eq(attendance.protocolId, "r-1"));
		const disclosed = async (
			person: string,
			ids: string[],
			kind: "user" | "system",
		) =>
			host.as({ kind }, () =>
				host.datasets.disclose(KEY, {
					ids,
					subject: { person: [person] },
					locale: "en",
					timeZone: "UTC",
				}),
			);
		const none = { from: null, until: null, role: null, weight: null };

		const [attended] = await disclosed("P-2", ["r-1/0"], "system");
		expect(attended).toMatchObject({
			others: 2,
			internal: 0,
			data: { personId: "P-2", role: "chair", weight: 3, proxyFor: [] },
		});
		expect(attended!.summary).toContain("export\\_attended");

		const [reduced] = await disclosed("P-2", ["r-1/0"], "user");
		expect(reduced).toMatchObject({
			others: 2,
			internal: 1,
			data: { personId: "P-2", ...none },
		});
		// Nothing is withheld where nothing is recorded.
		const [plain] = await disclosed("P-2", ["r-2/0"], "user");
		expect(plain).toMatchObject({ others: 0, internal: 0 });

		const [represented] = await disclosed("P-1", ["r-1/0"], "system");
		expect(represented).toMatchObject({
			others: 2,
			internal: 0,
			owners: { person: ["P-1"] },
			data: { personId: null, displayName: null, ...none, proxyFor: ["P-1"] },
		});
		expect(represented!.summary).toContain("export\\_represented");
	} finally {
		await host.close();
	}
});
