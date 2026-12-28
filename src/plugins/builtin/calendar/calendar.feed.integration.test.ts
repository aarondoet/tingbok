/*
 * The subscription feed against PostgreSQL, on two instances: a user's token answers their feed and nobody else's,
 * the audience and kind rules decide what a feed holds, removal follows the instance setting, and a rotated or
 * turned-off token stops working on every instance at once. The feed needs no CalDAV account.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import ICAL from "ical.js";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { nobody } from "../../../../tests/helpers/invited-people.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { type FeedEnv, feedBody, feedTokenHash } from "./feed.ts";
import { feedToken } from "./schema.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const BASE = "https://tingbok.example.org";
const database = await useTestDatabase();

let first: TestHost;
let second: TestHost;

beforeAll(async () => {
	const manifest = (await import("./manifest.ts")).default;
	const serverEntry = (await import("./server.ts")).default;
	const options = {
		plugins: [
			{
				manifest,
				server: serverEntry as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		baseUrl: BASE,
		users: [
			{ id: "u-ana", name: "Ana", email: "ana@example.org", locale: "en" },
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "en" },
		],
		userGroups: { "u-ben": ["Board"] },
	};
	first = await createTestHost(options);
	second = await createTestHost(options);
	for (const host of [first, second]) {
		(host.access(CONSUMER).get(CAL) as CalendarExports).registerSourceKind({
			id: "meeting",
			label: "Meeting" as never,
			defaultEnabled: true,
		});
	}
});

afterAll(async () => {
	await first?.close();
	await second?.close();
});

/** Runs an action on one instance as the given user, as its host calls it. */
async function actAs<T = unknown>(
	host: TestHost,
	userId: string,
	name: string,
	input: Record<string, unknown>,
): Promise<T> {
	const action = host.action(CAL, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{ db: host.db(CAL), actor: { kind: "user", id: userId } } as never,
	)) as T;
}

function exportsOf(host: TestHost): CalendarExports {
	return host.access(CONSUMER).get(CAL) as CalendarExports;
}

/** The handler of a feed route, as the host registered it. */
function routeOf(host: TestHost, path: string) {
	const found = host.surfaces(CAL).routes.find((route) => route.path === path);
	if (found === undefined) throw new Error(`no route ${path}`);
	return found.route;
}

/** Calls a feed route on one instance, the way the host calls it for a request. */
async function getFeed(
	host: TestHost,
	path: "/feed/:file" | "/feed/:file/source/:plugin/:entity",
	params: Record<string, string>,
	headers: Record<string, string> = {},
): Promise<Response> {
	return (await routeOf(host, path).handler(
		undefined as never,
		{
			db: host.db(CAL),
			actor: { kind: "anonymous" },
			params,
			headers: new Headers(headers),
		} as never,
	)) as Response;
}

/** The token in a feed URL the server returned. */
function tokenOf(url: string): string {
	return url.slice(url.lastIndexOf("/") + 1).replace(/\.ics$/, "");
}

/** The feed file's parameter for a token. */
const fileOf = (token: string) => ({ file: `${token}.ics` });

/** The UIDs and summaries of the events in a feed text. */
function eventsOf(text: string): { uid: string; summary: string }[] {
	const root = new ICAL.Component(ICAL.parse(text));
	return root.getAllSubcomponents("vevent").map((event) => ({
		uid: event.getFirstPropertyValue("uid") as string,
		summary: event.getFirstPropertyValue("summary") as string,
	}));
}

/** The start of an event as the iCalendar text writes it. */
function startOf(component: ICAL.Component): string {
	return (
		component.getFirstPropertyValue("dtstart") as ICAL.Time
	).toICALString();
}

const uidOf = (sourceKey: string) => `${sourceKey}@tingbok.example.org`;
const KEY = (n: number) => `${CONSUMER}/meeting:${n}`;

describe("the feed token", () => {
	it("is shown once on rotation and stored only as its hash", async () => {
		const made = await actAs<{ url: string; webcalUrl: string }>(
			first,
			"u-ana",
			"rotateFeed",
			{},
		);
		expect(made.url).toBe(
			`${BASE}/api/v1/plugins/builtin/calendar/feed/${tokenOf(made.url)}.ics`,
		);
		expect(made.webcalUrl).toBe(
			`webcal://tingbok.example.org/api/v1/plugins/builtin/calendar/feed/${tokenOf(made.url)}.ics`,
		);
		const rows = await first.db(CAL).select().from(feedToken);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.tokenHash).toBe(feedTokenHash(tokenOf(made.url)));
		expect(rows[0]!.tokenHash).not.toBe(tokenOf(made.url));
		expect(await actAs(first, "u-ana", "feedStatus", {})).toMatchObject({
			active: true,
		});
	});

	it("answers the feed of its owner with the events the owner receives", async () => {
		const token = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		// Ana's own event, a group event (Ben is in the Board), a shared-calendar event and an everyone event.
		await exportsOf(first).upsertEvent({
			sourceKey: KEY(1),
			title: "Ana plan",
			start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
			end: Temporal.PlainDateTime.from("2026-12-12T19:30:00"),
			audience: { users: ["u-ana"] },
		});
		await exportsOf(first).upsertEvent({
			sourceKey: KEY(2),
			title: "Board dinner",
			start: Temporal.PlainDate.from("2026-12-24"),
			audience: { groups: ["Board"] },
		});
		await exportsOf(first).upsertEvent({
			sourceKey: KEY(3),
			title: "Team lunch",
			start: Temporal.PlainDateTime.from("2026-12-14T12:00:00"),
			audience: { everyone: true },
		});
		await exportsOf(first).upsertEvent({
			sourceKey: KEY(4),
			title: "Shared only",
			start: Temporal.PlainDateTime.from("2026-12-15T09:00:00"),
			audience: { sharedCalendar: true },
		});
		// A second event for the Board, with its optional fields: the group is read once for both.
		await exportsOf(first).upsertEvent({
			sourceKey: KEY(5),
			title: "Board minutes",
			start: Temporal.PlainDateTime.from("2026-12-20T10:00:00"),
			end: Temporal.PlainDateTime.from("2026-12-20T11:00:00"),
			description: "Agenda attached",
			location: "Room 2",
			url: "https://example.org/minutes",
			audience: { groups: ["Board"] },
		});

		const response = await getFeed(first, "/feed/:file", fileOf(token));
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe(
			"text/calendar; charset=utf-8",
		);
		const text = await response.text();
		expect(eventsOf(text)).toEqual([
			{ uid: uidOf(KEY(1)), summary: "Ana plan" },
			{ uid: uidOf(KEY(3)), summary: "Team lunch" },
		]);
		// Timed values are UTC instants; the all-day value is a date.
		const root = new ICAL.Component(ICAL.parse(text));
		const [plan] = root.getAllSubcomponents("vevent");
		expect(startOf(plan!)).toBe("20261212T180000Z");
		expect(text).toContain("DTSTAMP:");
	});

	it("gives another user their own feed, with the group event and not Ana's", async () => {
		const token = tokenOf(
			(await actAs<{ url: string }>(second, "u-ben", "rotateFeed", {})).url,
		);
		const text = await (
			await getFeed(second, "/feed/:file", fileOf(token))
		).text();
		expect(eventsOf(text)).toEqual([
			{ uid: uidOf(KEY(2)), summary: "Board dinner" },
			{ uid: uidOf(KEY(3)), summary: "Team lunch" },
			{ uid: uidOf(KEY(5)), summary: "Board minutes" },
		]);
		// The optional fields of an event reach the text.
		expect(text).toContain("LOCATION:Room 2");
		expect(text).toContain("DESCRIPTION:Agenda attached");
		expect(text).toContain("URL;VALUE=URI:https://example.org/minutes");
	});

	it("answers 304 to the current entity tag and the whole feed to a new one", async () => {
		const token = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		// Rotation changed the token, not the events; the feed text is the same, so is the tag.
		const first200 = await getFeed(first, "/feed/:file", fileOf(token));
		const tag = first200.headers.get("etag");
		expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
		const again = await getFeed(first, "/feed/:file", fileOf(token), {
			"if-none-match": tag!,
		});
		expect(again.status).toBe(304);
		expect(await again.text()).toBe("");
		expect(again.headers.get("etag")).toBe(tag);
		const stale = await getFeed(first, "/feed/:file", fileOf(token), {
			"if-none-match": '"old"',
		});
		expect(stale.status).toBe(200);
	});

	it("answers one source's entry to its receivers and 404 to anyone else", async () => {
		const ana = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		const ben = tokenOf(
			(await actAs<{ url: string }>(second, "u-ben", "rotateFeed", {})).url,
		);
		const source = (token: string, n: number) =>
			getFeed(first, "/feed/:file/source/:plugin/:entity", {
				file: `${token}.ics`,
				plugin: CONSUMER,
				entity: `meeting:${n}.ics`,
			});
		const own = await source(ana, 1);
		expect(own.status).toBe(200);
		expect(eventsOf(await own.text())).toEqual([
			{ uid: uidOf(KEY(1)), summary: "Ana plan" },
		]);
		expect((await source(ben, 1)).status).toBe(404);
		expect((await source(ana, 99)).status).toBe(404);
		const malformed = await getFeed(
			first,
			"/feed/:file/source/:plugin/:entity",
			{ file: `${ana}.ics`, plugin: CONSUMER, entity: "meeting-1.ics" },
		);
		expect(malformed.status).toBe(404);
	});

	it("answers 404 for an unknown, malformed or missing token", async () => {
		const unknown = "a".repeat(43);
		expect((await getFeed(first, "/feed/:file", fileOf(unknown))).status).toBe(
			404,
		);
		expect(
			(await getFeed(first, "/feed/:file", { file: "nope.ics" })).status,
		).toBe(404);
		expect(
			(await getFeed(first, "/feed/:file", { file: unknown })).status,
		).toBe(404);
	});

	it("leaves out a source kind the user turned off", async () => {
		const token = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		await actAs(first, "u-ana", "saveSourceKind", {
			key: `${CONSUMER}/meeting`,
			enabled: false,
		});
		const text = await (
			await getFeed(first, "/feed/:file", fileOf(token))
		).text();
		expect(eventsOf(text)).toEqual([]);
		await actAs(first, "u-ana", "saveSourceKind", {
			key: `${CONSUMER}/meeting`,
			enabled: true,
		});
	});

	it("leaves a removed event out, or keeps it as cancelled, per the removal setting", async () => {
		const token = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		await exportsOf(first).removeEvent(KEY(1));
		let text = await (
			await getFeed(first, "/feed/:file", fileOf(token))
		).text();
		expect(eventsOf(text).map((event) => event.uid)).not.toContain(
			uidOf(KEY(1)),
		);

		await actAs(first, "u-ana", "saveSettings", { removeMode: "cancel" });
		text = await (await getFeed(first, "/feed/:file", fileOf(token))).text();
		const cancelled = new ICAL.Component(ICAL.parse(text))
			.getAllSubcomponents("vevent")
			.find((event) => event.getFirstPropertyValue("uid") === uidOf(KEY(1)));
		expect(cancelled?.getFirstPropertyValue("status")).toBe("CANCELLED");
		await actAs(first, "u-ana", "saveSettings", { removeMode: "delete" });
	});

	it("stops a rotated token at once, on every instance", async () => {
		const old = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		const made = await actAs<{ url: string }>(
			second,
			"u-ana",
			"rotateFeed",
			{},
		);
		const fresh = tokenOf(made.url);
		expect(fresh).not.toBe(old);
		expect((await getFeed(first, "/feed/:file", fileOf(old))).status).toBe(404);
		expect((await getFeed(second, "/feed/:file", fileOf(old))).status).toBe(
			404,
		);
		expect((await getFeed(first, "/feed/:file", fileOf(fresh))).status).toBe(
			200,
		);
	});

	it("stops working when the feed is turned off, and a new token starts it again", async () => {
		const token = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		await actAs(second, "u-ana", "turnOffFeed", {});
		expect((await getFeed(first, "/feed/:file", fileOf(token))).status).toBe(
			404,
		);
		expect(await actAs(first, "u-ana", "feedStatus", {})).toEqual({
			active: false,
		});
		const again = tokenOf(
			(await actAs<{ url: string }>(first, "u-ana", "rotateFeed", {})).url,
		);
		expect((await getFeed(second, "/feed/:file", fileOf(again))).status).toBe(
			200,
		);
	});
});

describe("the feed's times", () => {
	it("exports the calendar text of a list of events as its own writer does", () => {
		const text = exportsOf(first).buildICS([
			{
				event: {
					uid: "one@example.org",
					stamp: Temporal.Instant.from("2026-12-01T10:00:00Z"),
					title: "Exported",
					start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
					status: "TENTATIVE",
				},
				zone: "UTC",
			},
		]);
		expect(eventsOf(text)).toEqual([
			{ uid: "one@example.org", summary: "Exported" },
		]);
	});

	it("writes each event in the zone its time zone context resolves to", async () => {
		await exportsOf(first).upsertEvent(
			{
				sourceKey: KEY(20),
				title: "Berlin board",
				start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
				audience: { users: ["u-ana"] },
			},
			{ typeId: "type-berlin" },
		);
		await exportsOf(first).upsertEvent({
			sourceKey: KEY(21),
			title: "Plain",
			start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
			audience: { users: ["u-ana"] },
		});
		// A `time.timezone` answer for the type: the same wall clock is a different instant.
		const env: FeedEnv = {
			baseUrl: BASE,
			removeMode: async () => "delete",
			people: nobody,
			zoneOf: async (context) =>
				context?.typeId === "type-berlin" ? "Europe/Berlin" : "UTC",
			withGroups: async () => [],
			kindDefault: () => true,
		};
		const { body } = await feedBody(first.db(CAL), env, "u-ana");
		const root = new ICAL.Component(ICAL.parse(body));
		const starts = Object.fromEntries(
			root
				.getAllSubcomponents("vevent")
				.map((event) => [
					event.getFirstPropertyValue("summary"),
					startOf(event),
				]),
		);
		expect(starts["Berlin board"]).toBe("20261212T170000Z");
		expect(starts["Plain"]).toBe("20261212T180000Z");
	});
});
