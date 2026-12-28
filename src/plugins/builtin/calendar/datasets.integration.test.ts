import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	type DatasetSeed,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import manifest from "./manifest.ts";
import { CALDAV } from "./providers.ts";
import {
	account,
	attendee,
	calendar,
	link,
	sourceEvent,
	task,
} from "./schema.ts";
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

const EVENTS = `${ID}/events`;
const INVITATIONS = `${ID}/invitations`;
const keyOf = (id: string) => `${ID}/event:${id}`;

/** An event of u-1 that is over and one far ahead, one of u-2, and one of another plugin; each invites somebody. */
async function eventSetup(): Promise<DatasetSeed> {
	const { host } = await setup();
	const db = host.db(ID);
	await db.delete(task);
	await db.delete(link);
	await db.delete(sourceEvent);
	const event = (
		sourceKey: string,
		createdBy: string | null,
		payload: Record<string, unknown>,
	) => ({
		sourceKey,
		pluginId: createdBy === null ? "example:shop" : ID,
		kind: "event",
		payload: { allDay: false, status: "confirmed", reminders: [], ...payload },
		audience: {},
		payloadHash: "h",
		createdBy,
		updatedAt: day(1),
	});
	await db.insert(sourceEvent).values([
		event(keyOf("e-1"), "u-1", {
			title: "Dinner",
			start: "2020-02-01T18:00:00",
			end: "2020-02-01T22:00:00",
			location: "Canteen",
			description: "Bring bread",
			url: "https://example.org/dinner",
		}),
		event(keyOf("e-2"), "u-1", {
			title: "Trip",
			start: "2999-02-01",
			allDay: true,
		}),
		event(keyOf("e-3"), "u-2", {
			title: "Lunch",
			start: "2999-03-01T12:00:00",
		}),
		event("example:shop/sale:1", null, { title: "Sale", start: "2020-01-01" }),
	]);
	const invited = (
		id: string,
		sourceKey: string,
		who: { personId: string } | { address: string; name?: string },
		on: number,
		more: Partial<typeof attendee.$inferInsert> = {},
	) => ({
		id,
		sourceKey,
		position: 0,
		...who,
		tokenHash: `hash-${id}`,
		token: "SECRET-sealed",
		createdAt: day(on),
		...more,
	});
	await db.insert(attendee).values([
		invited("i-1", keyOf("e-1"), { personId: "P-1" }, 1, {
			reply: "declined",
			repliedAt: day(2),
		}),
		invited(
			"i-2",
			keyOf("e-1"),
			{ address: "gus@example.org", name: "Gus" },
			1,
			{
				position: 1,
			},
		),
		invited("i-3", keyOf("e-2"), { personId: "P-2" }, 4),
		invited("i-4", keyOf("e-3"), { personId: "P-1" }, 4, { removed: true }),
		invited("i-5", "example:shop/sale:1", { personId: "P-1" }, 4),
	]);
	await db.insert(link).values({
		id: "l-1",
		sourceKey: keyOf("e-1"),
		calendarId: "c-1",
		uid: "u",
		href: "https://dav.example.org/c-1/u.ics",
		lastPushedHash: "h",
		state: "synced",
		createdAt: day(1),
		updatedAt: day(1),
	});
	return {
		host,
		cutoff: Temporal.Instant.from("2026-12-03T00:00:00Z"),
		owners: { user: "u-1" },
	};
}

for (const check of datasetChecks({ dataset: EVENTS, setup: eventSetup })) {
	it(check.name, check.run);
}
for (const check of datasetChecks({
	dataset: INVITATIONS,
	setup: async () => ({ ...(await eventSetup()), owners: { person: "P-1" } }),
})) {
	it(check.name, check.run);
}

it("gives a user the events they created, without whom they invited", async () => {
	const { host } = await eventSetup();
	try {
		const disclose = (key: string, ids: string[], subject: object) =>
			host.as({ kind: "user" }, () =>
				host.datasets.disclose(key, {
					ids,
					subject,
					locale: "en",
					timeZone: "UTC",
				}),
			);
		const [dinner, ...rest] = await disclose(
			EVENTS,
			[keyOf("e-1"), keyOf("e-3"), "example:shop/sale:1"],
			{ user: ["u-1"] },
		);
		expect(rest).toEqual([]);
		expect(dinner).toMatchObject({
			others: 2,
			data: { title: "Dinner", location: "Canteen", attendees: [] },
		});
		expect(JSON.stringify(dinner)).not.toContain("gus@example.org");
		expect(dinner!.summary).toContain("Bring bread");

		const invitations = await disclose(INVITATIONS, ["i-1", "i-4", "i-5"], {
			person: ["P-1"],
		});
		expect(
			invitations.map(({ id, data }) => [
				id,
				(data as { title: string; reply: string | null }).title,
				(data as { title: string; reply: string | null }).reply,
			]),
		).toEqual([
			["i-1", "Dinner", "declined"],
			["i-5", "Sale", null],
		]);
		expect(JSON.stringify(invitations)).not.toMatch(/gus@|SECRET/);
	} finally {
		await host.close();
	}
});

it("says how an event repeats, and which of its dates differ", async () => {
	const { host } = await eventSetup();
	try {
		const details = { allDay: false, status: "confirmed", reminders: [] };
		const start = "2020-02-03T18:00:00";
		await host
			.db(ID)
			.update(sourceEvent)
			.set({
				payload: {
					...details,
					title: "Choir",
					start,
					recurrence: {
						rule: "FREQ=WEEKLY;BYDAY=MO",
						exceptions: [
							{ at: "2020-02-10T18:00:00" },
							{
								at: "2020-02-17T18:00:00",
								event: {
									...details,
									title: "Concert",
									start: "2020-02-18T19:00:00",
									end: "2020-02-18T21:00:00",
									location: "Church",
								},
							},
							{
								at: "2020-02-24T18:00:00",
								event: { ...details, title: "Choir", start },
							},
						],
					},
				},
			})
			.where(eq(sourceEvent.sourceKey, keyOf("e-1")));
		const [choir] = await host.as({ kind: "user" }, () =>
			host.datasets.disclose(EVENTS, {
				ids: [keyOf("e-1")],
				subject: { user: ["u-1"] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(choir!.data).toMatchObject({
			recurrence: {
				rule: "FREQ=WEEKLY;BYDAY=MO",
				exceptions: [
					{ at: "2020-02-10T18:00:00", event: null },
					{
						event: {
							title: "Concert",
							end: "2020-02-18T21:00:00",
							location: "Church",
						},
					},
					{ event: { end: null, location: null } },
				],
			},
		});
		expect(choir!.summary).toMatch(/export\\?_repeats/);
		// A series without an end is never over.
		await expect(
			host.datasets.purge(EVENTS, {
				ids: [keyOf("e-1")],
				actor: { kind: "system" },
			}),
		).resolves.toEqual([]);
	} finally {
		await host.close();
	}
});

it("purges an event with its invitations, but none that is still to come", async () => {
	const { host } = await eventSetup();
	try {
		await expect(
			host.datasets.purge(EVENTS, {
				ids: [keyOf("e-1"), keyOf("e-2")],
				actor: { kind: "system" },
			}),
		).resolves.toEqual([keyOf("e-1")]);
		const db = host.db(ID);
		expect(
			(await db.select().from(attendee)).map(({ id }) => id).sort(),
		).toEqual(["i-3", "i-4", "i-5"]);
		await expect(db.select().from(link)).resolves.toEqual([]);
	} finally {
		await host.close();
	}
});
