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
import en from "./messages/english.ts";
import manifest from "./manifest.ts";
import { printJob } from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_printer_", Object.keys(en)),
);

const ID = "builtin:printer" as PluginId;
const KEY = `${ID}/jobs`;
const database = await useTestDatabase();
const day = (n: number) => `2026-12-0${n}T12:00:00.000Z`;

/** Two jobs of u-1 and u-2 on both sides of the cutoff, and one the system queued. */
async function setup(): Promise<DatasetSeed> {
	const host = await createTestHost({
		plugins: [
			{
				manifest: manifest as never,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
	});
	const db = host.db(ID);
	await db.delete(printJob);
	const job = (id: string, requestedBy: string | null, on: number) => ({
		id,
		printerId: "office",
		printerUri: "ipp://SECRET-host/print",
		printerName: "Office",
		requestedBy,
		jobName: `${id}.pdf`,
		options: { copies: 2 },
		state: "completed",
		createdAt: day(on),
		updatedAt: day(on),
	});
	await db
		.insert(printJob)
		.values([job("j-1", "u-1", 1), job("j-2", "u-2", 4), job("j-3", null, 1)]);
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-03T00:00:00Z"),
		owners: { user: "u-1" },
	};
}

for (const check of datasetChecks({ dataset: KEY, setup })) {
	it(check.name, check.run);
}

/** The records of these ids as the subject gets them from this actor. */
async function disclosed(
	ids: string[],
	subject: { person?: string[]; user?: string[] },
	kind: "user" | "system" = "user",
) {
	const { host } = await setup();
	try {
		return await host.as({ kind }, () =>
			host.datasets.disclose(KEY, {
				ids,
				subject,
				locale: "en",
				timeZone: "UTC",
			}),
		);
	} finally {
		await host.close();
	}
}

it("gives a user the jobs they asked for, without the printer's address", async () => {
	const records = await disclosed(["j-1", "j-2", "j-3"], { user: ["u-1"] });
	expect(records).toMatchObject([
		{
			id: "j-1",
			others: 0,
			internal: 0,
			data: {
				jobName: "j-1.pdf",
				printerName: "Office",
				options: { copies: 2 },
			},
		},
	]);
	expect(JSON.stringify(records)).not.toContain("SECRET");
	expect(records[0]!.summary).toContain("j-1.pdf");
});
