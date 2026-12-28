/*
 * Two instances on one database (two testkit hosts sharing the scratch database): an event created from the
 * "Upcoming" block on one instance must be in the block's live list on the other at once, with no pull in
 * between. The live list reads the shared mirror and the type's shared calendar from the database, so no
 * process-local state decides what the block shows. Capture is not repeated here: it writes into the
 * protocol's text through core's locked block write, which the testkit's protocol fake does not model.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const BEN = { kind: "user", id: "u-ben" } as const;
const SYSTEM = { kind: "system" } as const;
const database = await useTestDatabase();

const WINDOW = { from: "2027-03-01", range: "P7D" };

const protocols: TestProtocol[] = [
	{
		id: "live",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [
			{
				pluginId: CAL,
				lang: "calendar",
				access: "public",
				data: { ...WINDOW, calendars: ["type"] },
				body: "",
			},
		],
	},
];

let office: FakeCaldav;
let first: TestHost;
let second: TestHost;
let officeId = "";

beforeAll(async () => {
	office = await startFakeCaldav({
		username: "office",
		password: "pw-office",
		calendars: [{ name: "office", displayName: "Office" }],
	});
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	const hostOptions = {
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "en" },
		],
		userGroups: {},
		protocols,
	};
	first = await createTestHost(hostOptions);
	second = await createTestHost(hostOptions);

	// The shared office calendar is set up once, on the first instance; the second reads it from the database.
	await act(first, "saveSharedAccount", {
		label: "Office",
		provider: CALDAV,
		fields: {
			serverUrl: office.url,
			username: "office",
			password: "pw-office",
		},
	});
	const [shared] = await act<{ calendars: { id: string }[] }[]>(
		first,
		"sharedAccounts",
		{},
		SYSTEM,
	);
	officeId = shared!.calendars[0]!.id;
	await act(first, "setCalendar", {
		calendarId: officeId,
		pull: true,
		push: true,
	});
	// The testkit keeps settings in memory per host, so each host gets the value the database holds for both.
	for (const host of [first, second]) {
		await host
			.settingsOf(CAL)!
			.type("type-block")
			.set(
				{ sharedCalendarId: officeId },
				{ actor: { kind: "plugin", id: CAL } },
			);
	}
});

afterAll(async () => {
	await first?.close();
	await second?.close();
	await office?.close();
});

type Actor = { kind: "user" | "system"; id?: string };

async function act<T = unknown>(
	host: TestHost,
	name: string,
	input: Record<string, unknown>,
	actor: Actor = BEN,
): Promise<T> {
	const action = host.action(CAL, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{ db: host.db(CAL), actor } as never,
	)) as T;
}

/** The events the block shows for the protocol on one instance. */
async function shownBy(host: TestHost) {
	return act<{ mode: string; events: { title: string }[] }>(
		host,
		"blockEvents",
		{ protocolId: "live", attributes: { ...WINDOW, calendars: ["type"] } },
		SYSTEM,
	);
}

describe("two instances: the Upcoming block", () => {
	it("shows an event created on one instance on the other at once, without a pull", async () => {
		expect((await shownBy(second)).events).toEqual([]);

		await act(first, "createSharedEvent", {
			calendarId: officeId,
			title: "Planning",
			start: "2027-03-05",
			allDay: true,
		});

		for (const host of [first, second]) {
			const answer = await shownBy(host);
			expect(answer.mode).toBe("live");
			expect(answer.events.map((event) => event.title)).toEqual(["Planning"]);
		}
	});
});
