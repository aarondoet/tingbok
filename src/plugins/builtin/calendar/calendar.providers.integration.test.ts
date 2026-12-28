/* A calendar service that another plugin adds: its accounts, its sign-in page, and what is read and written there. */
import {
	ActionAbort,
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import type { AccountView, ServiceView } from "./accounts.ts";
import en from "./messages/english.ts";
import { account, calendarEvent, link, signIn } from "./schema.ts";
import type {
	CalendarAccount,
	CalendarChanges,
	CalendarProvider,
	CalendarSignIn,
} from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CLOUD = "example:cloud" as PluginId;
const PAGED = `${CLOUD}/paged`;
const KEYED = `${CLOUD}/keyed`;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const ADMIN = { kind: "user", id: "u-admin" } as const;
type User = { readonly kind: "user"; readonly id: string };
const { m: texts } = sampleMessages("plugin_example_cloud_", [
	"title",
	"description",
	"paged",
	"keyed",
	"field",
	"hint",
	"wrong_key",
	"kind",
]);
const text = (key: keyof typeof texts) => texts[key] as never;

/** The service: what it was asked, and the answers a test gives. */
const service = {
	calendars: vi.fn<CalendarProvider["calendars"]>(),
	changes: vi.fn<CalendarProvider["changes"]>(),
	write: vi.fn<CalendarProvider["write"]>(),
	remove: vi.fn<CalendarProvider["remove"]>(),
	start: vi.fn<CalendarSignIn["start"]>(),
	finish: vi.fn<CalendarSignIn["finish"]>(),
};
const calls = {
	calendars: (...input: Parameters<CalendarProvider["calendars"]>) =>
		service.calendars(...input),
	changes: (...input: Parameters<CalendarProvider["changes"]>) =>
		service.changes(...input),
	write: (...input: Parameters<CalendarProvider["write"]>) =>
		service.write(...input),
	remove: (...input: Parameters<CalendarProvider["remove"]>) =>
		service.remove(...input),
};

const database = await useTestDatabase();
let host: TestHost;
let cloud: ServerContext;

/** An instance of the app, with the plugin of the service on or off. */
const start = (enabled: PluginId[]) =>
	import("./server.ts").then(async (entry) =>
		createTestHost({
			database: databaseFromEnv(database.env),
			enabled,
			users: ["ana", "ben", "admin"].map((name) => ({
				id: `u-${name}`,
				name,
				email: `${name}@example.org`,
				locale: "en",
			})),
			permits: (actor, permission) =>
				actor.id === ADMIN.id || permission !== "builtin:calendar.manage",
			plugins: [
				{
					manifest: (await import("./manifest.ts")).default,
					server: entry.default as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
				{
					manifest: definePlugin({
						id: CLOUD,
						version: "1.0.0",
						apiVersion: "^0.0.0",
						title: text("title"),
						description: text("description"),
						dependencies: { required: { "builtin:calendar": "*" } },
					}),
					server: {
						actions: {},
						setup: (ctx: ServerContext) => {
							cloud = ctx;
							ctx.plugins.extend("builtin:calendar", (calendar) => {
								calendar.registerSourceKind({
									id: "training",
									label: text("kind"),
									defaultEnabled: true,
								});
								calendar.registerProvider({
									id: "keyed",
									label: text("keyed"),
									fields: [
										{ id: "club", label: text("field"), hint: text("hint") },
										{ id: "key", label: text("field"), type: "secret" },
										{ id: "team", label: text("field"), required: false },
									],
									...calls,
								});
								calendar.registerProvider({
									id: "paged",
									label: text("paged"),
									signIn: {
										start: (input) => service.start(input),
										finish: (input) => service.finish(input),
									},
									...calls,
								});
							});
						},
					} as never,
				},
			],
		}),
	);

beforeAll(async () => {
	host = await start([CAL, CLOUD]);
	expect([...host.failures]).toEqual([]);
});
afterAll(() => host?.close());
beforeEach(() => {
	service.calendars.mockResolvedValue([{ id: "team-1", name: "Team" }]);
	service.write.mockImplementation(async (_account, { uid }) => ({
		id: `at-${uid}`,
		version: "1",
	}));
	service.remove.mockResolvedValue(undefined);
	service.start.mockImplementation(async ({ state }) => ({
		url: `https://cloud.example.org/authorize?state=${state}`,
		keep: { verifier: "v-1" },
	}));
	service.finish.mockResolvedValue({
		values: { name: "ana@cloud" },
		secrets: { access: "a-1", refresh: "r-1" },
	});
});
afterEach(async () => {
	vi.resetAllMocks();
	await db().delete(account);
	await db().delete(signIn);
});

const db = () => host.db(CAL);
const act = async <T = AccountView>(
	name: string,
	input: object,
	actor: User = ANA,
	at = host,
) =>
	(await at.as(actor, () =>
		at
			.db(CAL)
			.transaction(async (tx) =>
				at
					.action(CAL, name)!
					.def.handler(input as never, { db: tx, actor } as never),
			),
	)) as T;

const typed = (fields: Record<string, string> = {}) => ({
	provider: KEYED,
	label: "Rowing",
	fields: { club: "rowing", key: "k-1", ...fields },
});

/** Opens the address a service sent somebody back to, and says where that leads. */
async function comeBack(query: Record<string, string>, actor: User = ANA) {
	const { route } = host
		.surfaces(CAL)
		.routes.find(({ path }) => path === "/sign-in")!;
	const answer = (await host.as(actor, () =>
		route.handler(
			undefined as never,
			{ db: db(), actor, query: new URLSearchParams(query) } as never,
		),
	)) as Response;
	expect(answer.status).toBe(303);
	return answer.headers.get("location")!.replace("http://localhost", "");
}
/** Starts a sign-in and answers the `state` its address carries. */
async function leave(
	input: object = {},
	{ actor = ANA as User, action = "signIn" } = {},
) {
	const { url } = await act<{ url: string }>(
		action,
		{ provider: PAGED, label: "Mine", fields: {}, ...input },
		actor,
	);
	return new URL(url).searchParams.get("state")!;
}

let ran = 0;
/** Runs what is queued since the last time, but for the pulls. A push runs on the instance `pushAt`. */
async function runQueued(pushAt = host): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		const job = host.enqueued[ran];
		if (job === undefined) return;
		ran += 1;
		const name = job.name.split("/")[1]!;
		if (name === "pull") continue;
		await (name === "push" ? pushAt : host).runJob(CAL, name, job.payload);
	}
}
const pull = (calendarId: string) => host.runJob(CAL, "pull", { calendarId });

/** An account at the keyed service whose calendar is read and receives events. */
async function connected() {
	const saved = await act("saveAccount", typed());
	const calendarId = saved.calendars[0]!.id;
	await act("setCalendar", {
		calendarId,
		pull: true,
		push: true,
		isDefault: true,
	});
	return { saved, calendarId };
}
const training = (id: number) => `${CLOUD}/training:${id}`;
const upsert = (id: number, title: string) =>
	cloud.plugins.get("builtin:calendar")!.upsertEvent({
		sourceKey: training(id),
		title,
		start: Temporal.PlainDateTime.from("2027-01-13T18:00:00"),
		audience: { users: ["u-ana"] },
	});
const linkOf = async (id: number) =>
	(
		await db()
			.select()
			.from(link)
			.where(eq(link.sourceKey, training(id)))
	)[0];

describe("the services", () => {
	it("are CalDAV and those of the plugins that are on, with what their forms ask for", async () => {
		const services = await act<ServiceView[]>("services", {});
		expect(services.map(({ key, signIn: page }) => [key, page])).toEqual([
			["builtin:calendar/caldav", false],
			[KEYED, false],
			[PAGED, true],
		]);
		expect(services[1]!.fields).toEqual([
			{
				id: "club",
				label: expect.any(String),
				hint: expect.any(String),
				type: "text",
				required: true,
			},
			{ id: "key", label: expect.any(String), type: "secret", required: true },
			{ id: "team", label: expect.any(String), type: "text", required: false },
		]);
	});
});

describe("an account with fields of its own", () => {
	it("is checked at the service and stored, its secrets sealed and never shown", async () => {
		const saved = await act("saveAccount", typed({ team: " A " }));
		expect(saved).toMatchObject({
			provider: KEYED,
			available: true,
			label: "Rowing",
			values: [
				{ id: "club", value: "rowing" },
				{ id: "team", value: "A" },
			],
			calendars: [{ displayName: "Team", href: "team-1" }],
		});
		expect(service.calendars.mock.calls[0]![0]).toMatchObject({
			values: { club: "rowing", team: "A" },
			secrets: { key: "k-1" },
		});
		const [row] = await db().select().from(account);
		expect(JSON.stringify([row, saved])).not.toContain("k-1");
	});

	it("keeps its service and its secret when it is changed, and drops an emptied optional field", async () => {
		const { id } = await act("saveAccount", typed({ team: "A" }));
		const saved = await act("saveAccount", {
			...typed({ club: "sailing", key: "", team: "" }),
			provider: PAGED,
			id,
		});
		expect(saved).toMatchObject({
			provider: KEYED,
			values: [{ id: "club", value: "sailing" }],
		});
		expect(service.calendars.mock.lastCall![0].secrets).toEqual({ key: "k-1" });
	});

	it("is refused without a required field, with the reason of the service, or with a general one", async () => {
		await expect(act("saveAccount", typed({ club: " " }))).rejects.toThrow(
			"error_fields_required",
		);
		service.calendars.mockRejectedValueOnce(new ActionAbort(text("wrong_key")));
		await expect(act("testAccount", typed())).rejects.toThrow("wrong_key");
		service.calendars.mockRejectedValueOnce(new Error("503"));
		await expect(act("saveAccount", typed())).rejects.toThrow(
			"error_account_unreachable",
		);
		await expect(
			act("saveAccount", { ...typed(), provider: "example:none/x" }),
		).rejects.toThrow("error_service_off");
		expect(await db().select().from(account)).toEqual([]);
	});

	it("can be tried before it is shared", async () => {
		await expect(act("testSharedAccount", typed(), ADMIN)).resolves.toEqual({
			calendars: [{ href: "team-1", displayName: "Team" }],
		});
		expect(await db().select().from(account)).toEqual([]);
	});

	it("has no sign-in page, and one with a page is not saved without it", async () => {
		await expect(act("signIn", typed())).rejects.toThrow("error_no_sign_in");
		await expect(
			act("saveAccount", { provider: PAGED, label: "Mine", fields: {} }),
		).rejects.toThrow("error_sign_in_needed");
	});
});

describe("the sign-in at the page of a service", () => {
	it("stores the account when the person is back, once", async () => {
		const state = await leave();
		const redirectUrl =
			"http://localhost/api/v1/plugins/builtin/calendar/sign-in";
		expect(service.start).toHaveBeenCalledWith({
			state,
			redirectUrl,
			account: { values: {}, secrets: {} },
		});
		// Nothing readable is stored on the way.
		const kept = JSON.stringify(await db().select().from(signIn));
		expect(kept).not.toContain(state);
		expect(kept).not.toContain("v-1");

		expect(await comeBack({ state, code: "c-1" })).toBe(
			"/settings?calendar-account=connected",
		);
		expect(service.finish).toHaveBeenCalledWith({
			query: { state, code: "c-1" },
			redirectUrl,
			keep: { verifier: "v-1" },
			account: { values: {}, secrets: {} },
		});
		const [mine] = await act<AccountView[]>("accounts", {});
		expect(mine).toMatchObject({
			provider: PAGED,
			label: "Mine",
			calendars: [{ displayName: "Team" }],
		});
		expect(service.calendars.mock.lastCall![0].secrets).toEqual({
			access: "a-1",
			refresh: "r-1",
		});

		expect(await comeBack({ state, code: "c-1" })).toBe(
			"/settings?calendar-account=expired",
		);
		expect(service.finish).toHaveBeenCalledTimes(1);
	});

	it("does not connect somebody who opens another person's link, nor one without a state", async () => {
		const state = await leave();
		expect(await comeBack({ state }, BEN)).toBe(
			"/settings?calendar-account=expired",
		);
		expect(await comeBack({})).toBe("/settings?calendar-account=expired");
		// The link was used up: its owner starts again.
		expect(await comeBack({ state })).toBe(
			"/settings?calendar-account=expired",
		);
		expect(service.finish).not.toHaveBeenCalled();
	});

	it("ends after an hour", async () => {
		const state = await leave();
		const over = { expiresAt: "2026-01-01T00:00:00Z" };
		await db().update(signIn).set(over);
		expect(await comeBack({ state })).toBe(
			"/settings?calendar-account=expired",
		);
		// The next start clears those that nobody came back from.
		await leave();
		await db().update(signIn).set(over);
		await leave();
		expect(await db().select().from(signIn)).toHaveLength(1);
	});

	it("stores nothing when the service refuses, and notes why for the administrators", async () => {
		service.finish.mockRejectedValueOnce(new Error("invalid_grant"));
		const state = await leave();
		expect(await comeBack({ state, error: "denied" })).toBe(
			"/settings?calendar-account=failed",
		);
		expect(await db().select().from(account)).toEqual([]);
		expect(host.logs.at(-1)).toMatchObject({
			level: "warn",
			message: "A calendar account could not be connected",
		});
	});

	it("goes to a page only", async () => {
		service.start.mockResolvedValueOnce({ url: "javascript:alert(1)" });
		await expect(leave()).rejects.toThrow("is https");
	});

	it("connects a shared account for whoever still manages the calendars", async () => {
		const shared = { actor: ADMIN, action: "signInShared" };
		expect(await comeBack({ state: await leave({}, shared) }, ADMIN)).toBe(
			"/admin/plugins?calendar-account=connected",
		);
		const [office] = await act<AccountView[]>("sharedAccounts", {}, ADMIN);
		expect(office).toMatchObject({ scope: "shared", provider: PAGED });

		// Ana had the right when she left, and has it no more.
		const state = await leave({}, { actor: ANA, action: "signInShared" });
		expect(await comeBack({ state })).toBe("/settings?calendar-account=failed");
		expect(await act<AccountView[]>("sharedAccounts", {}, ADMIN)).toHaveLength(
			1,
		);
	});

	it("renews the sign-in of a stored account, which keeps its calendars", async () => {
		await comeBack({ state: await leave() });
		const [before] = await act<AccountView[]>("accounts", {});
		await act("setCalendar", {
			calendarId: before!.calendars[0]!.id,
			pull: true,
		});
		service.finish.mockResolvedValueOnce({ secrets: { access: "a-2" } });
		const state = await leave({ id: before!.id, label: "Renamed" });
		await comeBack({ state });
		const [after, ...others] = await act<AccountView[]>("accounts", {});
		expect(others).toEqual([]);
		expect(after).toEqual({
			...before,
			label: "Renamed",
			calendars: [{ ...before!.calendars[0]!, pull: true }],
		});
		expect(service.calendars.mock.lastCall![0].secrets).toEqual({
			access: "a-2",
			refresh: "r-1",
		});
	});

	it("is forgotten with its user", async () => {
		await leave();
		await host.hooks.run("user.deleted", { userId: ANA.id }, {
			tx: db(),
		} as never);
		await host.deliverEvents();
		expect(await db().select().from(signIn)).toEqual([]);
	});
});

describe("secrets that run out", () => {
	const renewed = (name: string) =>
		vi.fn(async () => ({ access: name }) as Record<string, string>);
	const secretsNow = async (id: string) => {
		const seen: CalendarAccount["secrets"][] = [];
		service.calendars.mockImplementationOnce(async (opened) => {
			seen.push(opened.secrets);
			return [];
		});
		await act("testAccount", { ...typed({ key: "" }), id });
		return seen[0];
	};

	it("are renewed once for calls that find it out at the same time", async () => {
		const { calendarId, saved } = await connected();
		const fetches = [renewed("first"), renewed("second")];
		const answers: unknown[] = [];
		let waiting = 0;
		let release = () => {};
		const both = new Promise<void>((resolve) => (release = resolve));
		service.changes.mockImplementation(async (opened) => {
			const fetch = fetches[waiting]!;
			waiting += 1;
			if (waiting === 2) release();
			await both;
			answers.push(await opened.renew(fetch));
			return { changed: [], removed: [] };
		});
		await Promise.all([pull(calendarId), pull(calendarId)]);
		expect(answers).toHaveLength(2);
		expect(answers[0]).toEqual(answers[1]);
		expect(fetches.map((fetch) => fetch.mock.calls.length).sort()).toEqual([
			0, 1,
		]);
		expect(await secretsNow(saved.id)).toEqual(answers[0]);
	});

	it("are renewed again later in the same call", async () => {
		const { calendarId, saved } = await connected();
		service.changes.mockImplementation(async (opened) => {
			await opened.renew(renewed("one"));
			await opened.renew(renewed("two"));
			return { changed: [], removed: [] };
		});
		await pull(calendarId);
		expect(await secretsNow(saved.id)).toEqual({ key: "k-1", access: "two" });
	});

	it("are kept when the stored account is tested, not when another key is tried", async () => {
		const { id } = await act("saveAccount", typed());
		const renewing = (name: string) =>
			service.calendars.mockImplementationOnce(async (opened) => {
				expect(await opened.renew(renewed(name))).toMatchObject({
					access: name,
				});
				return [];
			});
		renewing("tested");
		await act("testAccount", { ...typed({ key: "" }), id });
		renewing("other");
		await act("testAccount", { ...typed({ key: "k-2" }), id });
		expect(await secretsNow(id)).toEqual({ key: "k-1", access: "tested" });
	});

	it("are stored with a new account that needed them at once", async () => {
		service.calendars.mockImplementationOnce(async (opened) => {
			await opened.renew(renewed("new"));
			return [];
		});
		const { id } = await act("saveAccount", typed());
		expect(await secretsNow(id)).toEqual({ key: "k-1", access: "new" });
	});

	it("are of no use once the account is gone", async () => {
		const { calendarId } = await connected();
		service.changes.mockImplementation(async (opened) => {
			await db().delete(account);
			await opened.renew(renewed("late"));
			return { changed: [], removed: [] };
		});
		await expect(pull(calendarId)).rejects.toThrow("was removed");
	});
});

describe("events at the service", () => {
	it("are written with what they say, updated with their version, and removed", async () => {
		await connected();
		await upsert(1, "Training");
		await runQueued();
		const [opened, first] = service.write.mock.lastCall!;
		expect(opened.secrets).toEqual({ key: "k-1" });
		expect(first).toMatchObject({
			calendarId: "team-1",
			timeZone: "UTC",
			event: { title: "Training" },
		});
		expect(first.event.start.toString()).toBe("2027-01-13T18:00:00");
		expect(first.ics).toContain("SUMMARY:Training");
		expect(first).not.toHaveProperty("id");

		service.write.mockResolvedValueOnce({ id: "e-1", overwritten: true });
		await upsert(1, "Training moved");
		await runQueued();
		expect(service.write.mock.lastCall![1]).toMatchObject({
			id: `at-${first.uid}`,
			version: "1",
			uid: first.uid,
			event: { title: "Training moved" },
		});
		expect(await linkOf(1)).toMatchObject({
			href: "e-1",
			etag: null,
			state: "externally_modified",
		});

		await cloud.plugins.get("builtin:calendar")!.removeEvent(training(1));
		await runQueued();
		expect(service.remove.mock.lastCall![1]).toEqual({
			calendarId: "team-1",
			id: "e-1",
		});
		expect(await linkOf(1)).toBeUndefined();
	});

	it("are written with their rule and the dates that differ, when they repeat", async () => {
		await connected();
		const at = (day: number, hour = 18) =>
			Temporal.PlainDateTime.from({ year: 2027, month: 1, day, hour });
		await cloud.plugins.get("builtin:calendar")!.upsertEvent({
			sourceKey: training(2),
			title: "Weekly training",
			start: at(13),
			recurrence: {
				rule: "FREQ=WEEKLY;BYDAY=WE;COUNT=5",
				exceptions: [
					{ at: at(20) },
					{ at: at(27), event: { title: "Late training", start: at(27, 20) } },
				],
			},
			audience: { users: ["u-ana"] },
		});
		await runQueued();
		const [, written] = service.write.mock.lastCall!;
		const { recurrence } = written.event;
		expect(recurrence!.rule).toBe("FREQ=WEEKLY;BYDAY=WE;COUNT=5");
		expect(
			recurrence!.exceptions!.map((exception) => [
				exception.at.toString(),
				exception.event?.title,
				exception.event?.start.toString(),
			]),
		).toEqual([
			["2027-01-20T18:00:00", undefined, undefined],
			["2027-01-27T18:00:00", "Late training", "2027-01-27T20:00:00"],
		]);
		expect(written.ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=5");
		expect(written.ics).toMatch(/EXDATE[^\r\n]*:20270120T180000/);
		expect(written.ics).toMatch(/RECURRENCE-ID[^\r\n]*:20270127T180000/);
	});

	it("are read as text or as what they say, from where the last answer ended", async () => {
		const { calendarId } = await connected();
		const answer: CalendarChanges = {
			changed: [
				{
					id: "s-1",
					version: "7",
					uid: "u-1",
					timeZone: "Europe/Berlin",
					event: {
						title: "Race",
						start: Temporal.PlainDateTime.from("2027-01-20T10:00:00"),
						end: Temporal.PlainDateTime.from("2027-01-20T12:00:00"),
						location: "Lake",
					},
				},
				{
					id: "s-2",
					ics: [
						"BEGIN:VCALENDAR",
						"VERSION:2.0",
						"BEGIN:VEVENT",
						"UID:u-2",
						"DTSTART;VALUE=DATE:20270121",
						"SUMMARY:Rest day",
						"END:VEVENT",
						"END:VCALENDAR",
					].join("\r\n"),
				},
			],
			removed: [],
			cursor: "c-1",
		};
		service.changes.mockResolvedValueOnce(answer);
		await pull(calendarId);
		expect(service.changes.mock.lastCall![1]).toEqual({
			calendarId: "team-1",
			known: new Map(),
		});
		const events = () =>
			host.as(ANA, () =>
				cloud.plugins.get("builtin:calendar")!.listEvents({
					userId: ANA.id,
					calendarIds: [calendarId],
					from: Temporal.Instant.from("2027-01-19T00:00:00Z"),
					to: Temporal.Instant.from("2027-01-23T00:00:00Z"),
				}),
			);
		expect(await events()).toMatchObject([
			{ title: "Race", start: "2027-01-20T09:00:00", allDay: false },
			{ title: "Rest day", start: "2027-01-21", allDay: true },
		]);

		service.changes.mockResolvedValueOnce({ changed: [], removed: ["s-1"] });
		await pull(calendarId);
		expect(service.changes.mock.lastCall![1]).toEqual({
			calendarId: "team-1",
			cursor: "c-1",
			known: new Map([
				["s-1", "7"],
				["s-2", undefined],
			]),
		});
		expect(await events()).toMatchObject([{ title: "Rest day" }]);

		// An answer about the whole calendar: what it does not name is gone.
		service.changes.mockResolvedValueOnce({
			changed: [],
			removed: [],
			all: [],
		});
		await pull(calendarId);
		expect(await events()).toEqual([]);
	});
});

it("creates a single event at a service that gives no versions", async () => {
	const { calendarId } = await connected();
	service.write.mockResolvedValueOnce({ id: "s-9" });
	const created = await host.as(ANA, () =>
		cloud.plugins.get("builtin:calendar")!.createEvent({
			calendarId,
			title: "Lunch",
			start: Temporal.PlainDateTime.from("2027-01-12T18:00:00"),
		}),
	);
	expect(created).toEqual({
		href: "s-9",
		sourceKey: expect.stringMatching(/^builtin:calendar\/event:/),
	});
	const [mirrored] = await db().select().from(calendarEvent);
	expect(mirrored).toMatchObject({ href: "s-9", etag: null, summary: "Lunch" });
});

describe("while the plugin of the service is off", () => {
	it("keeps the account, reads nothing, and writes what is due once it is on again", async () => {
		const { calendarId } = await connected();
		await upsert(2, "Later");
		const without = await start([CAL]);
		try {
			const [mine] = await act<AccountView[]>("accounts", {}, ANA, without);
			expect(mine).toMatchObject({
				provider: KEYED,
				available: false,
				values: [{ id: "club", value: "rowing" }],
			});
			expect(
				(await act<ServiceView[]>("services", {}, ANA, without)).map(
					({ key }) => key,
				),
			).toEqual(["builtin:calendar/caldav"]);
			await expect(
				act("testAccount", { ...typed(), id: mine!.id }, ANA, without),
			).rejects.toThrow("error_service_off");
			await without.runJob(CAL, "pull", { calendarId });
			expect(service.changes).not.toHaveBeenCalled();

			// The push fails and stays due.
			await expect(runQueued(without)).rejects.toThrow("is switched off");
			expect(service.write).not.toHaveBeenCalled();
		} finally {
			await without.close();
		}
		await host.hooks.run("plugin.enable", { pluginId: CLOUD }, {
			tx: db(),
		} as never);
		await runQueued();
		expect(service.write.mock.lastCall![1].event.title).toBe("Later");
	});

	it("does not care about a plugin without accounts", async () => {
		const queued = host.enqueued.length;
		await host.hooks.run("plugin.enable", { pluginId: CLOUD }, {
			tx: db(),
		} as never);
		await host.deliverEvents();
		expect(host.enqueued).toHaveLength(queued);
	});
});
