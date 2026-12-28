/*
 * Two instances on one database (two testkit hosts sharing the scratch database): an event written on both at
 * once, and a push that two workers run at once, must leave one link and one calendar object. The source-key
 * lock, the unique (source, calendar) rows and the create-if-absent write keep the instances from duplicating it.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";
import { link } from "./schema.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const database = await useTestDatabase();

let server: FakeCaldav;
let first: TestHost;
let second: TestHost;

beforeAll(async () => {
	server = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [{ name: "work", displayName: "Work" }],
	});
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
		users: [
			{ id: "u-ana", name: "Ana", email: "ana@example.org", locale: "en" },
		],
	};
	first = await createTestHost(options);
	second = await createTestHost(options);
});

afterAll(async () => {
	await first?.close();
	await second?.close();
	await server?.close();
});

/** Runs an action on one instance, as its host calls it (the signed-in user is Ana). */
async function act<T = unknown>(
	host: TestHost,
	name: string,
	input: Record<string, unknown>,
): Promise<T> {
	const action = host.action(CAL, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{ db: host.db(CAL), actor: { kind: "user", id: "u-ana" } } as never,
	)) as T;
}

function api(host: TestHost, caller: PluginId = CONSUMER): CalendarExports {
	return host.access(caller).get(CAL) as CalendarExports;
}

/** The push jobs one instance queued and has not run yet. */
function pushJobsOf(host: TestHost): { name: string; payload: unknown }[] {
	return host.enqueued.filter((job) => job.name === `${CAL}/push`);
}

describe("two instances", () => {
	it("write one event once, even when both write it at the same time", async () => {
		await act(first, "saveAccount", {
			label: "Home",
			provider: CALDAV,
			fields: {
				serverUrl: server.url,
				username: "ana",
				password: "pw-ana",
			},
		});
		const [work] = await act<{ id: string; displayName: string }[]>(
			first,
			"calendars",
			{},
		);
		await act(first, "setCalendar", {
			calendarId: work!.id,
			isDefault: true,
			push: true,
		});
		for (const host of [first, second]) {
			api(host).registerSourceKind({
				id: "meeting",
				label: "Meeting" as never,
				defaultEnabled: true,
			});
		}

		const input = {
			sourceKey: `${CONSUMER}/meeting:7`,
			title: "Shared plan",
			start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
			audience: { users: ["u-ana"] },
		};
		await Promise.all([
			api(first).upsertEvent(input),
			api(second).upsertEvent(input),
		]);

		// Each instance runs the reconciliation batch it was given, so the two instances queue the same target
		// (an at-least-once delivery); then the two push jobs run at once.
		await first.deliverEvents();
		await second.deliverEvents();
		for (const host of [first, second]) {
			for (const job of host.enqueued.filter(
				(item) => item.name === `${CAL}/reconcile`,
			))
				await host.runJob(CAL, "reconcile", job.payload);
		}
		await first.deliverEvents();
		await second.deliverEvents();
		const jobs = [...pushJobsOf(first), ...pushJobsOf(second)];
		expect(jobs.length).toBeGreaterThan(0);
		await Promise.all(
			jobs.map((job) => first.runJob(CAL, "push", job.payload)),
		);
		await Promise.all(
			jobs.map((job) => second.runJob(CAL, "push", job.payload)),
		);

		const copies = [...server.objects.values()].filter((item) =>
			item.data.includes("UID:example:meetings/meeting:7@localhost"),
		);
		expect(copies).toHaveLength(1);
		const links = await first
			.db(CAL)
			.select()
			.from(link)
			.where(eq(link.sourceKey, `${CONSUMER}/meeting:7`));
		expect(links).toHaveLength(1);
		expect(links[0]?.state).toBe("synced");
	});
});

describe("two instances resyncing", () => {
	it("queue one waiting batch per event, whichever of them noticed a new user", async () => {
		const before = [first, second].map((host) => host.enqueued.length);
		const keysOf = (name: string) =>
			[first, second].map((host, index) =>
				host.enqueued
					.slice(before[index])
					.filter((job) => job.name === `${CAL}/${name}`)
					.map((job) => job.key),
			);
		for (const [host, userId] of [
			[first, "u-one"],
			[second, "u-two"],
		] as const) {
			await host.hooks.run("user.created", { userId }, {
				tx: host.db(CAL) as never,
			} as never);
			await host.deliverEvents();
			await host.runJob(CAL, "resync", {});
		}
		// The queue keeps one waiting job per key, in the database that the instances share.
		expect(new Set(keysOf("resync").flat())).toEqual(
			new Set(["resync-everyone"]),
		);
		const [onFirst, onSecond] = keysOf("reconcile");
		expect(onFirst).toEqual([`reconcile:${CONSUMER}/meeting:7:resync`]);
		expect(onSecond).toEqual(onFirst);
	});
});

describe("two instances pulling one calendar", () => {
	it("apply one answer, so the event appears once on both", async () => {
		const [work] = await act<{ id: string }[]>(first, "calendars", {});
		await act(first, "setCalendar", { calendarId: work!.id, pull: true });
		server.externalWrite(
			"/dav/calendars/ana/work/pulled-once.ics",
			[
				"BEGIN:VCALENDAR",
				"VERSION:2.0",
				"PRODID:-//test//EN",
				"BEGIN:VEVENT",
				"UID:pulled-once@x",
				"DTSTART:20270501T100000Z",
				"SUMMARY:Pulled once",
				"END:VEVENT",
				"END:VCALENDAR",
			].join("\r\n"),
		);
		const pulls = [first, second].flatMap((host) =>
			host.enqueued
				.filter((job) => job.name === `${CAL}/pull`)
				.map((job) => ({ host, payload: job.payload })),
		);
		expect(pulls.length).toBeGreaterThan(0);
		await Promise.all(
			[first, second].map((host) =>
				host.runJob(CAL, "pull", { calendarId: work!.id }),
			),
		);
		const range = {
			userId: "u-ana",
			calendarIds: [work!.id],
			from: Temporal.Instant.from("2027-04-30T00:00:00Z"),
			to: Temporal.Instant.from("2027-05-31T00:00:00Z"),
		};
		for (const host of [first, second]) {
			const titles = (await api(host).listEvents(range)).map(
				(event) => event.title,
			);
			expect(titles.filter((title) => title === "Pulled once")).toHaveLength(1);
		}
	});
});
