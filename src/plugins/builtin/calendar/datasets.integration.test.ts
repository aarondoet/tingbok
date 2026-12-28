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
import { CALDAV } from "./providers.ts";
import { account, calendar } from "./schema.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const ID = "builtin:calendar" as PluginId;
const KEY = `${ID}/accounts`;
const database = await useTestDatabase();
const day = (n: number) => `2026-12-0${n}T12:00:00.000Z`;

/** Two accounts of u-1 and u-2 on both sides of the cutoff, and a shared one, which no dataset lists. */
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
	await db.delete(account);
	const row = (id: string, ownerId: string | null, on: number) => ({
		id,
		scope: ownerId === null ? "shared" : "user",
		ownerId,
		label: `Account ${id}`,
		provider: CALDAV,
		values: {
			serverUrl: "https://dav.example.org/",
			username: `user-${id}`,
		},
		secrets: { password: "SECRET-sealed" },
		createdAt: day(on),
		updatedAt: day(on),
	});
	await db
		.insert(account)
		.values([row("a-1", "u-1", 1), row("a-2", "u-2", 4), row("a-3", null, 1)]);
	const entry = (id: string, accountId: string, displayName: string) => ({
		id,
		accountId,
		href: `https://dav.example.org/${id}/`,
		displayName,
		createdAt: day(1),
		updatedAt: day(1),
	});
	await db
		.insert(calendar)
		.values([
			entry("c-1", "a-1", "Work"),
			entry("c-2", "a-1", "Home"),
			entry("c-3", "a-2", "Other"),
		]);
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

it("gives a user their accounts with the calendars, never the password", async () => {
	const records = await disclosed(["a-1", "a-2", "a-3"], { user: ["u-1"] });
	expect(records).toMatchObject([
		{
			id: "a-1",
			others: 0,
			internal: 0,
			data: {
				values: { username: "user-a-1" },
				calendars: [{ displayName: "Home" }, { displayName: "Work" }],
			},
		},
	]);
	expect(JSON.stringify(records)).not.toContain("SECRET");
	expect(records[0]!.summary).toContain("Home, Work");
});

it("names the service by its key, and the fields by their ids, while its plugin is off", async () => {
	const seeded = await setup();
	try {
		await seeded.host
			.db(ID)
			.update(account)
			.set({ provider: "example:gone/cloud", values: { club: "rowing" } });
		const [record] = await seeded.host.as({ kind: "user" }, () =>
			seeded.host.datasets.disclose(KEY, {
				ids: ["a-1"],
				subject: { user: ["u-1"] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(record!.summary).toContain("example:gone/cloud");
		expect(record!.summary).toContain("club");
		expect(record!.summary).toContain("rowing");
	} finally {
		await seeded.host.close();
	}
});
