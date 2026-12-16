/*
 * The calendar feed is a read path of the confidentiality suite. A reader gets the events their audience gives
 * them, and the text of an event they may not receive never reaches their feed, neither the whole feed nor a
 * per-source feed. Each restricted event carries every marker of the internal scopes, so a leak shows.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import en from "../../src/plugins/builtin/calendar/messages/en.json" with { type: "json" };
import type { CalendarExports } from "../../src/plugins/builtin/calendar/types.ts";
import { ALL_INTERNAL_MARKERS, PUBLIC_MARKER } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/calendar/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const BASE = "https://tingbok.example.org";
const database = await useTestDatabase();

let host: TestHost;

beforeAll(async () => {
	const manifest = (
		await import("../../src/plugins/builtin/calendar/manifest.ts")
	).default;
	const serverEntry = (
		await import("../../src/plugins/builtin/calendar/server.ts")
	).default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: serverEntry as never,
				migrations: fileURLToPath(
					new URL(
						"../../src/plugins/builtin/calendar/drizzle",
						import.meta.url,
					),
				),
			},
		],
		database: databaseFromEnv(database.env),
		baseUrl: BASE,
		users: [
			{ id: "u-public", name: "Pia", email: "pia@example.org", locale: "en" },
			{ id: "u-board", name: "Bo", email: "bo@example.org", locale: "en" },
		],
		userGroups: { "u-board": ["Board"] },
	});
	exportsOf().registerSourceKind({
		id: "meeting",
		label: "Meeting" as never,
		defaultEnabled: true,
	});
});

afterAll(async () => {
	await host?.close();
});

function exportsOf(): CalendarExports {
	return host.access(CONSUMER).get(CAL) as CalendarExports;
}

/** Runs an action as the given user, the way the host calls it. */
async function actAs<T = unknown>(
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

/** Calls a feed route the way the host calls it for an anonymous request. */
async function getFeed(
	path: "/feed/:file" | "/feed/:file/source/:plugin/:entity",
	params: Record<string, string>,
): Promise<Response> {
	const found = host.surfaces(CAL).routes.find((route) => route.path === path);
	if (found === undefined) throw new Error(`no route ${path}`);
	return (await found.route.handler(
		undefined as never,
		{
			db: host.db(CAL),
			actor: { kind: "anonymous" },
			params,
			headers: new Headers(),
		} as never,
	)) as Response;
}

/** The token of a feed URL the server returned. */
function tokenOf(url: string): string {
	return url.slice(url.lastIndexOf("/") + 1).replace(/\.ics$/, "");
}

/** The text of a feed with its folded lines joined again (RFC 5545: a line break and a space continue a line). */
function unfolded(text: string): string {
	return text.replace(/\r\n[ \t]/g, "");
}

/** Asserts that none of the internal markers appears in `value`. */
function expectNoMarkers(value: unknown): void {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	for (const marker of ALL_INTERNAL_MARKERS) {
		expect(text, `the marker ${marker} leaked`).not.toContain(marker);
	}
}

const KEY = (n: number) => `${CONSUMER}/meeting:${n}`;
const ALL_MARKERS = ALL_INTERNAL_MARKERS.join(" ");

describe("confidentiality of the calendar feed", () => {
	it("gives a reader no internal marker from an event they may not receive, and gives them the public one", async () => {
		const publicToken = tokenOf(
			(await actAs<{ url: string }>("u-public", "rotateFeed", {})).url,
		);
		const boardToken = tokenOf(
			(await actAs<{ url: string }>("u-board", "rotateFeed", {})).url,
		);
		// The public event: the text every reader sees. The restricted events hold every internal marker.
		await exportsOf().upsertEvent({
			sourceKey: KEY(1),
			title: "Public lunch",
			description: PUBLIC_MARKER,
			start: Temporal.PlainDateTime.from("2026-12-14T12:00:00"),
			audience: { everyone: true },
		});
		await exportsOf().upsertEvent({
			sourceKey: KEY(2),
			title: "Board item",
			description: ALL_MARKERS,
			start: Temporal.PlainDateTime.from("2026-12-15T18:00:00"),
			audience: { groups: ["Board"] },
		});
		await exportsOf().upsertEvent({
			sourceKey: KEY(3),
			title: "Personal note",
			description: ALL_MARKERS,
			start: Temporal.PlainDateTime.from("2026-12-16T09:00:00"),
			audience: { users: ["u-board"] },
		});
		await exportsOf().upsertEvent({
			sourceKey: KEY(4),
			title: "Shared item",
			description: ALL_MARKERS,
			start: Temporal.PlainDateTime.from("2026-12-17T09:00:00"),
			audience: { sharedCalendar: true },
		});

		const publicFeed = await (
			await getFeed("/feed/:file", { file: `${publicToken}.ics` })
		).text();
		expect(publicFeed).toContain("SUMMARY:Public lunch");
		expect(unfolded(publicFeed)).toContain(PUBLIC_MARKER);
		expect(publicFeed).not.toContain("Board item");
		expect(publicFeed).not.toContain("Personal note");
		expect(publicFeed).not.toContain("Shared item");
		expectNoMarkers(unfolded(publicFeed));

		// The reader who may receive the restricted events sees their markers, so the check above is not vacuous.
		const boardFeed = await (
			await getFeed("/feed/:file", { file: `${boardToken}.ics` })
		).text();
		expect(boardFeed).toContain("SUMMARY:Board item");
		for (const marker of ALL_INTERNAL_MARKERS) {
			expect(unfolded(boardFeed)).toContain(marker);
		}
	});

	it("answers a per-source feed of an event the reader may not receive with 404, and no marker", async () => {
		const publicToken = tokenOf(
			(await actAs<{ url: string }>("u-public", "rotateFeed", {})).url,
		);
		const response = await getFeed("/feed/:file/source/:plugin/:entity", {
			file: `${publicToken}.ics`,
			plugin: CONSUMER,
			entity: "meeting:2",
		});
		expect(response.status).toBe(404);
		expectNoMarkers(await response.text());
	});
});
