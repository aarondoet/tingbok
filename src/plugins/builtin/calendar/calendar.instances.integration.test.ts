/*
 * Two instances on one database (two testkit hosts sharing the scratch database): an event written on both at
 * once, and a push that two workers run at once, must leave one link and one calendar object. The source-key
 * lock, the unique (source, calendar) rows and the create-if-absent write keep the instances from duplicating it.
 */
import { definePlugin, type PluginId } from "@tingbok/plugin-sdk";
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
import { attendee, link, sourceEvent } from "./schema.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const database = await useTestDatabase();
const { m: texts } = sampleMessages("plugin_example_mail_", ["text"]);
/** The mails both instances sent, by their key. */
const mails = new Map<string, string>();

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
			{
				manifest: definePlugin({
					id: "builtin:mail" as PluginId,
					version: "0.7.0",
					apiVersion: "^0.0.0",
					title: texts.text as never,
					description: texts.text as never,
				}),
				server: {
					actions: {},
					// As the real one, it keeps one mail per key in the database that the instances share.
					setup: () => ({
						isConfigured: async () => true,
						sendMail: async (mail: { to: string; idempotencyKey: string }) => {
							mails.set(mail.idempotencyKey, mail.to);
						},
					}),
				} as never,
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

describe("two instances inviting", () => {
	it("keep each attendee once, and write to each once per change", async () => {
		const sourceKey = `${CONSUMER}/meeting:8`;
		const input = {
			sourceKey,
			title: "Shared dinner",
			start: Temporal.Now.plainDateISO("UTC").add({ days: 30 }),
			audience: {},
			attendees: ["gus@example.org", "ida@example.org"].map((address) => ({
				address,
			})),
		};
		await Promise.all([
			api(first).upsertEvent(input),
			api(second).upsertEvent(input),
		]);
		await first.deliverEvents();
		await second.deliverEvents();
		await Promise.all(
			[first, second].map((host) => host.runJob(CAL, "invite", { sourceKey })),
		);
		expect([...mails.values()].toSorted()).toEqual([
			"gus@example.org",
			"ida@example.org",
		]);

		const rows = await first
			.db(CAL)
			.select()
			.from(attendee)
			.where(eq(attendee.sourceKey, sourceKey));
		expect(rows).toHaveLength(2);
		// Another time on one instance asks again; the other instance knows it at once.
		await api(second).upsertEvent({
			...input,
			start: input.start.add({ days: 1 }),
		});
		await second.runJob(CAL, "invite", { sourceKey });
		await first.runJob(CAL, "invite", { sourceKey });
		expect(mails.size).toBe(4);
		expect(await api(first).attendeesOf(sourceKey)).toEqual(
			await api(second).attendeesOf(sourceKey),
		);
	});
});

describe("two instances changing one series", () => {
	it("split it once, refuse the other change, and write to its attendees once", async () => {
		const [work] = await act<{ id: string }[]>(first, "calendars", {});
		const monday = Temporal.Now.plainDateISO("UTC");
		const start = monday
			.add({ days: 22 - monday.dayOfWeek })
			.toPlainDateTime({ hour: 18 });
		await act(first, "createEvent", {
			calendarId: work!.id,
			title: "Choir",
			start: start.toString(),
			end: start.add({ hours: 2 }).toString(),
			allDay: false,
			rule: "FREQ=WEEKLY;BYDAY=MO;COUNT=6",
			people: [],
			addresses: [{ address: "choir@example.org" }],
		});
		const own = async () =>
			(
				await first
					.db(CAL)
					.select()
					.from(sourceEvent)
					.where(eq(sourceEvent.pluginId, CAL))
			).map(({ sourceKey, payload }) => ({
				sourceKey,
				...(payload as { title: string; recurrence: { rule: string } }),
			}));
		const { sourceKey } = (await own())[0]!;
		await first.runJob(CAL, "invite", { sourceKey });
		mails.clear();

		// Both have the form open for the same version, and send it at the same time.
		const selection = {
			sourceKey,
			scope: "following",
			at: start.add({ weeks: 2 }).toString(),
		};
		const change = async (host: TestHost, title: string) => {
			const shown = await act<{ attendees: { id: string }[] }>(
				host,
				"ownEvent",
				selection,
			);
			return () =>
				act<{ sourceKey: string }>(host, "changeEvent", {
					...shown,
					...selection,
					title,
					attendees: shown.attendees.map(({ id }) => id),
					people: [],
					addresses: [],
				});
		};
		const sends = [
			await change(first, "Choir one"),
			await change(second, "Choir two"),
		];
		const results = await Promise.allSettled(sends.map((send) => send()));
		const done = results.filter((result) => result.status === "fulfilled");
		const refused = results.filter((result) => result.status === "rejected");
		expect(done).toHaveLength(1);
		expect(refused.map(({ reason }) => String(reason))).toEqual([
			expect.stringContaining("error_event_changed"),
		]);

		const winner = results[0]!.status === "fulfilled" ? "one" : "two";
		const next = done[0]!.value.sourceKey;
		const events = await own();
		expect(events).toHaveLength(2);
		expect(events.find((event) => event.sourceKey === sourceKey)!.title).toBe(
			"Choir",
		);
		expect(events.find((event) => event.sourceKey === next)!.title).toBe(
			`Choir ${winner}`,
		);

		await Promise.all(
			[first, second].flatMap((host) =>
				[sourceKey, next].map((key) =>
					host.runJob(CAL, "invite", { sourceKey: key }),
				),
			),
		);
		expect([...mails.values()]).toEqual(["choir@example.org"]);
	});
});
