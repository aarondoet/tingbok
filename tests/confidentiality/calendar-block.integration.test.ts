/*
 * The calendar block is a read path of the confidentiality suite. Its live events belong to the protocol's
 * draft, so a reader who may not read the protocol's internal text gets no event from it, and the refusal
 * carries no marker. The system actor, which may read everything, gets the events, so the refusal is not a
 * vacuous pass. Each event carries every marker of the internal scopes.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import en from "../../src/plugins/builtin/calendar/messages/english.ts";
import {
	account,
	calendar,
	calendarEvent,
} from "../../src/plugins/builtin/calendar/schema.ts";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { ALL_INTERNAL_MARKERS } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/calendar/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
/** A signed-in reader of the meeting type without internal read (the testkit grants that to `system` only). */
const READER = { kind: "user", id: "u-reader" } as const;
const SYSTEM = { kind: "system" } as const;
const SHARED = "cal-shared";
const WINDOW = { from: "2027-03-01", range: "P7D", calendars: [SHARED] };
const LIVE = "draft-live";

const database = await useTestDatabase();

/** A calendar block of a protocol, with the attributes the block's data schema takes. */
function block(data: Record<string, unknown>) {
	return {
		pluginId: CAL,
		lang: "calendar",
		access: "internal" as const,
		data,
		body: "",
	};
}

const protocols: TestProtocol[] = [
	{
		id: LIVE,
		typeId: "type-block",
		status: "draft",
		publicText: "",
		internalText: "",
		blocks: [block(WINDOW)],
	},
	{
		id: "captured",
		typeId: "type-block",
		status: "published",
		publicText: "",
		internalText: "",
		blocks: [block(WINDOW)],
	},
];

let host: TestHost;

beforeAll(async () => {
	const manifest = (
		await import("../../src/plugins/builtin/calendar/manifest.ts")
	).default;
	const server = (await import("../../src/plugins/builtin/calendar/server.ts"))
		.default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(
					new URL(
						"../../src/plugins/builtin/calendar/drizzle",
						import.meta.url,
					),
				),
			},
		],
		database: databaseFromEnv(database.env),
		protocols,
	});
	// A shared calendar with one event whose text holds every internal marker.
	const db = host.db(CAL);
	const now = "2027-01-01T00:00:00Z";
	await db.insert(account).values({
		id: "acc-shared",
		scope: "shared",
		ownerId: null,
		label: "Shared",
		provider: "builtin:calendar/caldav",
		values: { serverUrl: "https://dav.example.org", username: "shared" },
		secrets: { password: "sealed" },
		createdAt: now,
		updatedAt: now,
	});
	await db.insert(calendar).values({
		id: SHARED,
		accountId: "acc-shared",
		ownerId: null,
		href: "https://dav.example.org/shared/",
		displayName: "Shared",
		pull: true,
		push: true,
		isDefault: false,
		createdAt: now,
		updatedAt: now,
	});
	await db.insert(calendarEvent).values({
		id: "event-1",
		calendarId: SHARED,
		href: "https://dav.example.org/shared/1.ics",
		uid: "event-1",
		ical: "BEGIN:VEVENT\r\nEND:VEVENT\r\n",
		summary: ALL_INTERNAL_MARKERS.join(" "),
		status: "CONFIRMED",
		allDay: false,
		startWall: "2027-03-02T10:00:00",
		recurs: false,
		updatedAt: now,
	});
});

afterAll(async () => {
	await host?.close();
});

/** Runs the calendar's `blockEvents` action as the given actor, the way the host calls it. */
async function blockEvents(
	protocolId: string,
	actor: typeof READER | typeof SYSTEM,
): Promise<unknown> {
	const action = host.action(CAL, "blockEvents");
	if (action === undefined) throw new Error("no action blockEvents");
	return host
		.db(CAL)
		.transaction(
			async (tx) =>
				await action.def.handler(
					{ protocolId, attributes: WINDOW } as never,
					{ db: tx, actor } as never,
				),
		);
}

/** Asserts that none of the internal markers appears in `value`. */
function expectNoMarkers(value: unknown): void {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	for (const marker of ALL_INTERNAL_MARKERS) {
		expect(text, `the marker ${marker} leaked`).not.toContain(marker);
	}
}

describe("confidentiality of the calendar block", () => {
	it("gives a reader without internal access no event and no marker from a live block", async () => {
		const refusal = await blockEvents(LIVE, READER).then(
			() => undefined,
			(error: unknown) => error,
		);
		expect(refusal).toBeDefined();
		expectNoMarkers(
			String(refusal instanceof Error ? refusal.message : refusal),
		);
	});

	it("gives the system actor the events, so the refusal above is not vacuous", async () => {
		const answer = (await blockEvents(LIVE, SYSTEM)) as {
			mode: string;
			events: { title: string }[];
		};
		expect(answer.mode).toBe("live");
		expect(JSON.stringify(answer.events)).toContain(ALL_INTERNAL_MARKERS[0]!);
	});

	it("loads events into the view of a block for a reader of internal parts only", async () => {
		const load = (protocolId: string, reader: ActorRef) =>
			host
				.surfaces(CAL)
				.views.find((view) => view.lang === "calendar")!
				.load(
					{
						protocolId,
						version: "public",
						blocks: [{ attributes: WINDOW, body: "" }],
					},
					reader,
				);
		expect(JSON.stringify(await load(LIVE, SYSTEM))).toContain(
			ALL_INTERNAL_MARKERS[0]!,
		);
		for (const reader of [READER, { kind: "anonymous" } as const]) {
			for (const id of [LIVE, "captured"]) {
				expect(await load(id, reader)).toEqual([{}]);
			}
		}
	});

	it("gives a reader a captured list only, with no live events, for a published protocol", async () => {
		const answer = (await blockEvents("captured", READER)) as {
			mode: string;
			events: unknown[];
		};
		expect(answer).toEqual({ mode: "captured", events: [], addable: [] });
		expectNoMarkers(answer);
	});
});
