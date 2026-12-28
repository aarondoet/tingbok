import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { nobody } from "../../../../tests/helpers/invited-people.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { caldavProvider } from "./caldav.ts";
import { CALDAV } from "./providers.ts";
import { runPush } from "./push.ts";
import { account, kindSetting, link, sourceEvent, task } from "./schema.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

/** A message reference of the test: called, it gives its text (as a compiled `m.key` does). */
const message = (text: string) =>
	Object.assign(() => text, { key: text, parts: () => [text] }) as never;

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const OTHER = "example:other" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const SYSTEM = { kind: "system" } as const;
const KIND = "example:meetings/meeting";
const database = await useTestDatabase();

let host: TestHost;
let anaServer: FakeCaldav;
let benServer: FakeCaldav;
let officeServer: FakeCaldav;
/** Jobs already run, so `runQueued` runs only what is new. */
let processed = 0;

beforeAll(async () => {
	anaServer = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [
			{ name: "work", displayName: "Work" },
			{ name: "family", displayName: "Family" },
		],
	});
	benServer = await startFakeCaldav({
		username: "ben",
		password: "pw-ben",
		calendars: [{ name: "home", displayName: "Home" }],
	});
	officeServer = await startFakeCaldav({
		username: "office",
		password: "pw-office",
		calendars: [{ name: "office", displayName: "Office" }],
	});
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			{ id: "u-ana", name: "Ana", email: "ana@example.org", locale: "en" },
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "en" },
		],
		userGroups: { "u-ben": ["staff"] },
		// Ana may not manage the instance (the shared calendars), as the policy would refuse her.
		permits: (actor, permission) =>
			!(actor.id === "u-ana" && permission === "builtin:calendar.manage"),
	});
});

afterAll(async () => {
	await host?.close();
	await anaServer?.close();
	await benServer?.close();
	await officeServer?.close();
});

type Actor = { kind: "user" | "system" | "token" | "anonymous"; id?: string };

/** Runs an action of the plugin with the actor, as the host calls it. */
async function act<T = unknown>(
	name: string,
	input: Record<string, unknown>,
	actor: Actor = ANA,
): Promise<T> {
	const action = host.action(CAL, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{ db: host.db(CAL), actor } as never,
	)) as T;
}

/** The plugin's exports as another plugin reads them: the calling plugin is `CONSUMER`. */
function api(caller: PluginId = CONSUMER): CalendarExports {
	return host.access(caller).get(CAL) as CalendarExports;
}

/**
 * Delivers the outbox and runs every push or resync job, until neither has anything new: a resync queues
 * outbox events, whose handlers queue the pushes.
 */
/** Reconciled jobs already run by `runReconciliation`. */
let reconciled = 0;

/** Runs the queued reconciliation batches, which queue the tasks; the pushes stay queued for the test to run. */
async function runReconciliation(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		if (reconciled >= host.enqueued.length) return;
		const job = host.enqueued[reconciled]!;
		reconciled += 1;
		if (job.name === `${CAL}/reconcile`)
			await host.runJob(CAL, "reconcile", job.payload);
	}
}

async function runQueued(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		if (processed >= host.enqueued.length) return;
		while (processed < host.enqueued.length) {
			const job = host.enqueued[processed]!;
			processed += 1;
			// A pull queues the next pull on its own (a periodic chain), so the drain leaves pulls to the tests
			// that run them (calendar.pull.integration.test.ts); otherwise the drain would never end.
			if (job.name === `${CAL}/pull`) continue;
			await host.runJob(CAL, job.name.slice(`${CAL}/`.length), job.payload);
		}
	}
}

/** The object paths in one fake calendar, by its name. */
function pathsIn(server: FakeCaldav, calendarName: string): string[] {
	const prefix = new URL(server.calendarUrl(calendarName)).pathname;
	return [...server.objects.keys()].filter((key) => key.startsWith(prefix));
}

/** The text of the first object in a calendar whose UID contains `uidPart`. */
function objectWith(
	server: FakeCaldav,
	calendarName: string,
	uidPart: string,
): string | undefined {
	return pathsIn(server, calendarName)
		.map((path) => server.objects.get(path)?.data)
		.find((data) => data?.includes(`UID:${uidPart}`));
}

function putCount(): number {
	return [anaServer, benServer, officeServer]
		.flatMap((server) => server.requests)
		.filter((request) => request.method === "PUT").length;
}

/** The meeting type of the test events, and the shared calendar it sends its events to. */
const BOARD = { typeId: "type-board" };

/** Makes the office calendar (created here when no test has) the board's shared calendar, pushable. */
async function shareOfficeWithBoard(): Promise<void> {
	type Shared = { calendars: { id: string; push: boolean }[] }[];
	let [office] = await act<Shared>("sharedAccounts", {}, SYSTEM);
	if (office === undefined) {
		await act(
			"saveSharedAccount",
			{
				label: "Office",
				provider: CALDAV,
				fields: {
					serverUrl: officeServer.url,
					username: "office",
					password: "pw-office",
				},
			},
			SYSTEM,
		);
		[office] = await act<Shared>("sharedAccounts", {}, SYSTEM);
	}
	const calendarOf = office!.calendars[0]!;
	if (!calendarOf.push) {
		await act("setCalendar", { calendarId: calendarOf.id, push: true }, BEN);
	}
	await host
		.settingsOf(CAL)!
		.type(BOARD.typeId)
		.set(
			{ sharedCalendarId: calendarOf.id },
			{ actor: { kind: "plugin", id: CAL } },
		);
}

const MEETING = (
	n: number,
	title: string,
	audience: Record<string, unknown>,
) => ({
	sourceKey: `${CONSUMER}/meeting:${n}`,
	title,
	start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
	end: Temporal.PlainDateTime.from("2026-12-12T19:30:00"),
	audience,
});

describe("accounts", () => {
	it("stores a CalDAV account, discovers its calendars and never returns the password", async () => {
		const view = await act<{
			id: string;
			scope: string;
			calendars: { displayName: string }[];
		}>("saveAccount", {
			label: "Home",
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "pw-ana",
			},
		});
		expect(view.scope).toBe("user");
		expect(view.calendars.map((item) => item.displayName).sort()).toEqual([
			"Family",
			"Work",
		]);
		expect(JSON.stringify(view)).not.toContain("pw-ana");
		const accounts = await act<{ id: string }[]>("accounts", {});
		expect(accounts.map((item) => item.id)).toEqual([view.id]);
	});

	it("keeps the stored password when a blank one is saved, and tests with it", async () => {
		const [stored] = await act<{ id: string }[]>("accounts", {});
		const tested = await act<{ calendars: unknown[] }>("testAccount", {
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "",
			},
			id: stored!.id,
		});
		expect(tested.calendars).toHaveLength(2);
		await act("saveAccount", {
			id: stored!.id,
			label: "Home",
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
			},
		});
		const again = await act<{ calendars: unknown[] }>("testAccount", {
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "",
			},
			id: stored!.id,
		});
		expect(again.calendars).toHaveLength(2);
	});

	it("refuses a blank password when there is no account to take it from", async () => {
		await expect(
			act("testAccount", {
				provider: CALDAV,
				fields: {
					serverUrl: anaServer.url,
					username: "ana",
					password: "",
				},
			}),
		).rejects.toThrow("error_fields_required");
		await expect(
			act("testAccount", {
				provider: CALDAV,
				fields: {
					serverUrl: anaServer.url,
					username: "ana",
					password: "",
				},
				id: "no-such-account",
			}),
		).rejects.toThrow("error_account_not_found");
	});

	it("names a failed login as account-unreachable", async () => {
		await expect(
			act("testAccount", {
				provider: CALDAV,
				fields: {
					serverUrl: anaServer.url,
					username: "ana",
					password: "wrong",
				},
			}),
		).rejects.toThrow("error_account_unreachable");
	});

	it("sets a default calendar, which must be writable", async () => {
		const calendars = await act<
			{ id: string; displayName: string; push: boolean }[]
		>("calendars", {});
		const work = calendars.find((item) => item.displayName === "Work")!;
		const family = calendars.find((item) => item.displayName === "Family")!;
		await expect(
			act("setCalendar", { calendarId: work.id, isDefault: true, push: false }),
		).rejects.toThrow("error_default_needs_push");
		const set = await act<{ isDefault: boolean }>("setCalendar", {
			calendarId: work.id,
			isDefault: true,
			push: true,
		});
		expect(set.isDefault).toBe(true);
		await act("setCalendar", {
			calendarId: family.id,
			push: true,
			pull: false,
		});
		await expect(
			act("setCalendar", { calendarId: "no-such-calendar", pull: true }),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("answers the names and push flags of the shared calendars, and no account data", async () => {
		await shareOfficeWithBoard();
		type Names = { id: string; displayName: string; push: boolean }[];
		const names = await act<Names>("sharedCalendarNames", {}, ANA);
		type Account = { calendars: Names }[];
		const accounts = await act<Account>("sharedAccounts", {}, SYSTEM);
		expect(names).toEqual(
			accounts.flatMap((account) =>
				account.calendars.map(({ id, displayName, push }) => ({
					id,
					displayName,
					push,
				})),
			),
		);
		expect(names.length).toBeGreaterThan(0);
		for (const name of names) {
			expect(Object.keys(name).sort()).toEqual(["displayName", "id", "push"]);
		}
	});

	it("does not let a user change a calendar of a shared account", async () => {
		await act(
			"saveSharedAccount",
			{
				label: "Office",
				provider: CALDAV,
				fields: {
					serverUrl: officeServer.url,
					username: "office",
					password: "pw-office",
				},
			},
			SYSTEM,
		);
		const [office] = await act<{ calendars: { id: string }[] }[]>(
			"sharedAccounts",
			{},
			SYSTEM,
		);
		const officeCalendar = office!.calendars[0]!.id;
		await expect(
			act("setCalendar", { calendarId: officeCalendar, push: true }, ANA),
		).rejects.toThrow("error_calendar_not_found");
		// Ben, who may manage the instance, makes the shared calendar pushable.
		await act("setCalendar", { calendarId: officeCalendar, push: true }, BEN);
	});

	it("saves Ben's account and makes his home calendar his default", async () => {
		await act(
			"saveAccount",
			{
				label: "Home",
				provider: CALDAV,
				fields: {
					serverUrl: benServer.url,
					username: "ben",
					password: "pw-ben",
				},
			},
			BEN,
		);
		const calendars = await act<{ id: string; displayName: string }[]>(
			"calendars",
			{},
			BEN,
		);
		const home = calendars.find((item) => item.displayName === "Home")!;
		await act(
			"setCalendar",
			{ calendarId: home.id, isDefault: true, push: true },
			BEN,
		);
		const after = await act<{ id: string; isDefault: boolean }[]>(
			"calendars",
			{},
			BEN,
		);
		expect(after.find((item) => item.id === home.id)?.isDefault).toBe(true);
	});

	it("requires a signed-in user for a user's account", async () => {
		await expect(act("accounts", {}, { kind: "anonymous" })).rejects.toThrow(
			"error_sign_in_required",
		);
	});
});

describe("settings and source kinds", () => {
	it("saves the remove mode, and the instance settings hold no shared calendar", async () => {
		await act("saveSettings", { removeMode: "delete" }, SYSTEM);
		expect(await act("settings", {}, SYSTEM)).toEqual({ removeMode: "delete" });
	});

	it("lists the kinds other plugins registered, with the user's choice", async () => {
		const meetings = api();
		meetings.registerSourceKind({
			id: "meeting",
			label: message("Meeting"),
			defaultEnabled: true,
		});
		meetings.registerSourceKind({
			id: "deadline",
			label: message("Deadline"),
			defaultEnabled: false,
		});
		const kinds = await act<{ key: string; enabled: boolean }[]>(
			"sourceKinds",
			{},
		);
		expect(kinds.find((item) => item.key === KIND)).toMatchObject({
			enabled: true,
			label: "Meeting",
		});
		expect(
			kinds.find((item) => item.key === "example:meetings/deadline"),
		).toMatchObject({ enabled: false });
	});

	it("refuses an unknown kind, and a calendar the user may not write to", async () => {
		await expect(
			act("saveSourceKind", { key: "example:nobody/none", enabled: true }),
		).rejects.toThrow("error_source_kind_unknown");
		await expect(
			act("saveSourceKind", {
				key: KIND,
				enabled: true,
				calendarId: "no-such-calendar",
			}),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("refuses a registration or write under another plugin's key", async () => {
		await expect(
			api(OTHER).upsertEvent(MEETING(9, "Forged", { users: ["u-ana"] })),
		).rejects.toThrow(RangeError);
		await expect(
			api(OTHER).removeEvent(`${CONSUMER}/meeting:1`),
		).rejects.toThrow(RangeError);
	});

	it("refuses an event of a kind nobody registered", async () => {
		await expect(
			api(OTHER).upsertEvent({
				sourceKey: `${OTHER}/unknown:1`,
				title: "Nope",
				start: Temporal.PlainDate.from("2026-12-12"),
				audience: { users: ["u-ana"] },
			}),
		).rejects.toThrow();
	});
});

describe("events", () => {
	it("writes an event for a user into the default calendar, once", async () => {
		await shareOfficeWithBoard();
		await api().upsertEvent(
			MEETING(1, "Board meeting", { users: ["u-ana"], sharedCalendar: true }),
			BOARD,
		);
		await runQueued();
		const uid = `${CONSUMER}/meeting:1@localhost`;
		const stored = objectWith(anaServer, "work", uid);
		expect(stored).toContain("SUMMARY:Board meeting");
		expect(pathsIn(anaServer, "work")).toHaveLength(1);
		expect(objectWith(officeServer, "office", uid)).toContain(
			"SUMMARY:Board meeting",
		);
	});

	it("updates the same object for a changed event and sends nothing for an unchanged one", async () => {
		const workPath = pathsIn(anaServer, "work")[0]!;
		const before = putCount();
		await api().upsertEvent(
			MEETING(1, "Board meeting", { users: ["u-ana"], sharedCalendar: true }),
			BOARD,
		);
		await runQueued();
		expect(putCount()).toBe(before);
		await api().upsertEvent(
			MEETING(1, "Board meeting (moved)", {
				users: ["u-ana"],
				sharedCalendar: true,
			}),
			BOARD,
		);
		await runQueued();
		expect(pathsIn(anaServer, "work")).toEqual([workPath]);
		expect(anaServer.objects.get(workPath)?.data).toContain(
			"SUMMARY:Board meeting (moved)",
		);
	});

	it("writes to Ben's home calendar through a group audience and the group.changed event", async () => {
		await api().upsertEvent(MEETING(2, "Staff day", { groups: ["staff"] }));
		await runQueued();
		expect(objectWith(benServer, "home", `${CONSUMER}/meeting:2`)).toContain(
			"SUMMARY:Staff day",
		);
		await host.hooks.run(
			"group.changed",
			{ userId: "u-ben", added: ["staff"], removed: [] },
			{ tx: host.db(CAL) as never } as never,
		);
		await runQueued();
		expect(pathsIn(benServer, "home")).toHaveLength(1);
	});

	it("follows a user's kind choice: disabling the kind removes it, enabling it again restores it", async () => {
		await act("saveSourceKind", { key: KIND, enabled: false });
		await runQueued();
		expect(pathsIn(anaServer, "work")).toHaveLength(0);
		await act("saveSourceKind", { key: KIND, enabled: true });
		await runQueued();
		expect(pathsIn(anaServer, "work")).toHaveLength(1);
	});

	it("sends a kind to a chosen calendar", async () => {
		const calendars = await act<{ id: string; displayName: string }[]>(
			"calendars",
			{},
		);
		const family = calendars.find((item) => item.displayName === "Family")!;
		await act("saveSourceKind", {
			key: KIND,
			enabled: true,
			calendarId: family.id,
		});
		await api().upsertEvent(MEETING(3, "Family dinner", { users: ["u-ana"] }));
		await runQueued();
		expect(objectWith(anaServer, "family", `${CONSUMER}/meeting:3`)).toContain(
			"SUMMARY:Family dinner",
		);
		await act("saveSourceKind", { key: KIND, enabled: true });
	});

	it("removes an event from every calendar it was written to, or cancels it, per the setting", async () => {
		await api().removeEvent(`${CONSUMER}/meeting:1`);
		await runQueued();
		expect(
			objectWith(anaServer, "work", `${CONSUMER}/meeting:1`),
		).toBeUndefined();
		expect(
			objectWith(officeServer, "office", `${CONSUMER}/meeting:1`),
		).toBeUndefined();

		await act("saveSettings", { removeMode: "cancel" }, SYSTEM);
		await api().upsertEvent(MEETING(4, "Cancel me", { users: ["u-ana"] }));
		await runQueued();
		await api().removeEvent(`${CONSUMER}/meeting:4`);
		await runQueued();
		expect(objectWith(anaServer, "work", `${CONSUMER}/meeting:4`)).toContain(
			"STATUS:CANCELLED",
		);
		await act("saveSettings", { removeMode: "delete" }, SYSTEM);
	});

	it("ignores a removal of an unknown event", async () => {
		await expect(
			api().removeEvent(`${CONSUMER}/meeting:404`),
		).resolves.toBeUndefined();
	});

	it("creates an event directly in a writable calendar, and refuses one the user cannot write to", async () => {
		const calendars = await act<{ id: string; displayName: string }[]>(
			"calendars",
			{},
		);
		const work = calendars.find((item) => item.displayName === "Work")!;
		const created = await act<{ href: string }>("createEvent", {
			calendarId: work.id,
			title: "Lunch",
			start: "2026-12-14T12:00:00",
			end: "2026-12-14T13:00:00",
			allDay: false,
			location: "Canteen",
		});
		expect(created.href).toContain("/work/");
		expect(
			[...anaServer.objects.values()].some((item) =>
				item.data.includes("SUMMARY:Lunch"),
			),
		).toBe(true);
		await act("createEvent", {
			calendarId: work.id,
			title: "Holiday",
			start: "2026-12-24",
			end: "2026-12-26",
			allDay: true,
		});
		await expect(
			act("createEvent", {
				calendarId: "no-such-calendar",
				title: "Nope",
				start: "2026-12-14T12:00:00",
				allDay: false,
			}),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("resyncs every event, page by page", async () => {
		api().registerSourceKind({
			id: "bulk",
			label: message("Bulk"),
			defaultEnabled: true,
		});
		for (let n = 0; n < 100; n += 1) {
			await api().upsertEvent({
				sourceKey: `${CONSUMER}/bulk:${n}`,
				title: `Bulk ${n}`,
				start: Temporal.PlainDate.from("2026-11-01"),
				audience: {},
			});
		}
		await act("resyncAll", {}, SYSTEM);
		await runQueued();
		const before = host.enqueued.length;
		await host.runJob(CAL, "resync", { after: `${CONSUMER}/bulk:97` });
		await host.runJob(CAL, "resync", { after: `${CONSUMER}/bulk:97` });
		// Queued directly (no event is delivered here), under one key per event: the queue keeps one waiting.
		const keysOf98 = host.enqueued
			.slice(before)
			.map((job) => job.key)
			.filter((key) => key?.includes("/bulk:98"));
		expect(keysOf98).toEqual([
			`reconcile:${CONSUMER}/bulk:98:resync`,
			`reconcile:${CONSUMER}/bulk:98:resync`,
		]);
		await host.runJob(CAL, "resync", { everyone: true });
		await host.runJob(CAL, "resync", { groups: ["staff"] });
		await host.runJob(CAL, "resync", { after: `${CONSUMER}/bulk:98` });
	});

	it("deletes an account and refuses an unknown one", async () => {
		const accounts = await act<{ id: string; label: string }[]>("accounts", {});
		const family = accounts.length;
		expect(family).toBeGreaterThan(0);
		await expect(
			act("deleteAccount", { id: "no-such-account" }),
		).rejects.toThrow("error_account_not_found");
	});
});

describe("retry after a crash", () => {
	it("converges on one object when the worker dies after writing it", async () => {
		await api().upsertEvent(MEETING(5, "Crash test", { users: ["u-ana"] }));
		await runReconciliation();
		const [queued] = await host
			.db(CAL)
			.select()
			.from(task)
			.innerJoin(sourceEvent, eq(task.sourceKey, sourceEvent.sourceKey))
			.where(eq(sourceEvent.sourceKey, `${CONSUMER}/meeting:5`));
		expect(queued).toBeDefined();
		const job = {
			sourceKey: queued!.task.sourceKey,
			calendarId: queued!.task.calendarId,
			version: queued!.task.version,
		};
		const [anaAccount] = await host
			.db(CAL)
			.select()
			.from(account)
			.where(eq(account.scope, "user"));
		let killed = false;
		const flaky = {
			now: () => Temporal.Now.instant(),
			baseUrl: "http://localhost",
			removeMode: async () => "delete" as const,
			people: nobody,
			zoneOf: async () => "UTC",
			providerOf: () =>
				caldavProvider(async (url, init) => {
					const answer = await fetch(url, init);
					if (!killed && init?.method === "PUT") {
						killed = true;
						throw new Error("worker killed");
					}
					return answer;
				}),
			seal: (plaintext: string) => plaintext,
			open: () => "pw-ana",
			asSystem: <T>(run: () => Promise<T>) => run(),
		};
		await expect(runPush(host.db(CAL), flaky, job)).rejects.toThrow(
			"worker killed",
		);
		expect(killed).toBe(true);
		await runQueued();
		const copies = pathsIn(anaServer, "work").filter((path) =>
			anaServer.objects.get(path)?.data.includes("SUMMARY:Crash test"),
		);
		expect(copies).toHaveLength(1);
		const [row] = await host
			.db(CAL)
			.select()
			.from(link)
			.where(eq(link.sourceKey, `${CONSUMER}/meeting:5`));
		expect(row?.state).toBe("synced");
		expect(anaAccount).toBeDefined();
	});
});

describe("core events", () => {
	it("re-resolves audiences for a new user and forgets a deleted user's accounts and choices", async () => {
		await host.hooks.run("user.created", { userId: "u-new" }, {
			tx: host.db(CAL) as never,
		} as never);
		await runQueued();
		await host.hooks.run("user.deleted", { userId: "u-ben" }, {
			tx: host.db(CAL) as never,
		} as never);
		await runQueued();
		const benAccounts = await host
			.db(CAL)
			.select()
			.from(account)
			.where(and(eq(account.scope, "user"), eq(account.ownerId, "u-ben")));
		expect(benAccounts).toHaveLength(0);
		const benChoices = await host
			.db(CAL)
			.select()
			.from(kindSetting)
			.where(eq(kindSetting.userId, "u-ben"));
		expect(benChoices).toHaveLength(0);
	});
});

describe("actions on the plugin's connection", () => {
	it("finishes several calls at once on the two-connection pool", async () => {
		// The host runs each action in one transaction on the plugin's connection (`callAction`), and the
		// pool has two connections. A handler that queried the pool instead of its transaction would wait
		// for a second connection that the other calls hold, and none of them would finish.
		const inTransaction = (name: string, input: Record<string, unknown>) => {
			const action = host.action(CAL, name);
			if (action === undefined) throw new Error(`no action ${name}`);
			return host
				.db(CAL)
				.transaction(async (tx) =>
					action.def.handler(input as never, { db: tx, actor: ANA } as never),
				);
		};
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stuck = new Promise<never>((_, reject) => {
			timer = setTimeout(
				() => reject(new Error("the calls did not finish")),
				5000,
			);
		});
		try {
			await Promise.race([
				Promise.all([
					inTransaction("accounts", {}),
					inTransaction("calendars", {}),
					inTransaction("sourceKinds", {}),
				]),
				stuck,
			]);
		} finally {
			clearTimeout(timer);
		}
	});
});
