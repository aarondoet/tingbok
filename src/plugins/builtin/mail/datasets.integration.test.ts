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
import { delivery } from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
);

const ID = "builtin:mail" as PluginId;
const KEY = `${ID}/deliveries`;
const database = await useTestDatabase();
const day = (n: number) => `2026-12-0${n}T12:00:00.000Z`;

/** Four mails: a publication and an internal one to P-1, a test mail u-1 asked for, and one to P-2. */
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
		protocols: [
			{
				id: "r-1",
				slug: "r-1",
				typeId: "board",
				date: "2026-12-01",
				status: "published",
				publicText: "",
				internalText: "",
			},
		],
	});
	const db = host.db(ID);
	await db.delete(delivery);
	const mail = (id: string, on: number) => ({
		id,
		idempotencyKey: id,
		kind: "publish",
		state: "sent",
		toAddress: `${id}@example.org`,
		subject: `Subject ${id}`,
		bodyText: "SECRET-body",
		createdAt: day(on),
		updatedAt: day(on),
		sentAt: day(on),
	});
	await db.insert(delivery).values([
		{ ...mail("d-1", 1), personId: "P-1", protocolId: "r-1", access: "public" },
		{
			...mail("d-2", 2),
			personId: "P-1",
			protocolId: "r-1",
			access: "internal",
			requestedBy: "u-2",
		},
		{ ...mail("d-3", 4), kind: "test", requestedBy: "u-1" },
		{ ...mail("d-4", 5), kind: "send", state: "dry-run", personId: "P-2" },
	]);
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-03T00:00:00Z"),
		owners: { person: "P-1", user: "u-1" },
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

it("gives the mails a person got, without who asked for them and without their text", async () => {
	const records = await disclosed(["d-1", "d-2", "d-3", "d-4"], {
		person: ["P-1"],
	});
	expect(records).toMatchObject([
		{
			id: "d-1",
			others: 0,
			internal: 0,
			data: { to: "d-1@example.org", subject: "Subject d-1", state: "sent" },
		},
		// The exporting user may not read the internal version the mail carried.
		{
			id: "d-2",
			others: 1,
			internal: 1,
			data: { to: "d-2@example.org", subject: null, requestedBy: null },
		},
	]);
	expect(JSON.stringify(records)).not.toContain("SECRET");
	expect(records[0]!.summary).toContain("Subject d-1");
	const [, internal] = await disclosed(
		["d-1", "d-2"],
		{ person: ["P-1"] },
		"system",
	);
	expect(internal).toMatchObject({
		internal: 0,
		data: { subject: "Subject d-2" },
	});
});

it("gives a user the mails they asked for, without who got them", async () => {
	const [asked] = await disclosed(["d-3"], { user: ["u-1"] });
	expect(asked).toMatchObject({
		others: 1,
		internal: 0,
		data: { to: null, subject: null, requestedBy: "u-1" },
	});
	expect(asked!.summary).toContain("export\\_requested");
});

it("gives a mail that is about no protocol with its subject", async () => {
	const [record] = await disclosed(["d-4"], { person: ["P-2"] });
	expect(record).toMatchObject({
		internal: 0,
		data: { subject: "Subject d-4" },
	});
	expect(record!.summary).toContain("state\\_dry\\_run");
});
