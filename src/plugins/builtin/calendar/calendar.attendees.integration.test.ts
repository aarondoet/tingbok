/*
 * Attendees: who is invited to an event, the mails they get, the answers (in the app and through the link of the
 * mail), and which calendars and feeds show the event with whose names. The people directory is the real plugin; the
 * mail plugin is a stand-in that keeps what it was asked to send.
 */
import {
	ActionAbort,
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type FakeCaldav,
	startFakeCaldav,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	messageReference,
	sampleMessages,
} from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import type { PeopleExports } from "../people/types.ts";
import { CALDAV } from "./providers.ts";
import { attendee, calendar, link, sourceEvent } from "./schema.ts";
import type { CalendarEventInput, InvitationPageData } from "./types.ts";

// The texts of both languages, as `<locale>:<text>`, so a test sees in which one a mail is written.
vi.mock("./i18n.gen.js", async () => {
	const texts: Record<string, Record<string, string | { message: string }>> = {
		en: {
			...(await import("./messages/english.ts")).default,
		},
		de: {
			...(await import("./messages/de/events.json")).default,
			...(await import("./messages/de/invitations.json")).default,
		},
	};
	const message =
		(key: string) =>
		(
			params: Record<string, unknown> = {},
			{ locale = "en" }: { locale?: string } = {},
		) => {
			const found = texts[locale]![key]!;
			return (typeof found === "string" ? found : found.message).replace(
				/\{\$(\w+)(?: :\w+)?\}/g,
				(_match, name: string) => {
					const value = params[name];
					return Array.isArray(value) ? value.join(", ") : String(value);
				},
			);
		};
	return {
		m: Object.fromEntries(
			Object.keys(texts.en!).map((key) => [
				key,
				Object.assign(message(key), {
					key: `plugin_builtin_calendar_${key}`,
					parts: () => [key],
				}),
			]),
		),
	};
});

const CAL = "builtin:calendar" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const MAIL = "builtin:mail" as PluginId;
const CLUB = "example:club" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const NOBODY = { kind: "anonymous" } as const;
type Actor = { kind: "user" | "anonymous"; id?: string };

interface SentMail {
	to: string;
	subject: string;
	text: string;
	locale: string;
	attachments: { filename: string; content: Uint8Array }[];
	idempotencyKey: string;
}
const mail = {
	configured: true,
	sent: [] as SentMail[],
	/** The addresses the next sends fail for. */
	broken: new Set<string>(),
};
const replies: { sourceKey: string; personId?: string; reply: string }[] = [];
const { m: texts } = sampleMessages("plugin_example_club_", ["text"]);
const names = { title: texts.text as never, description: texts.text as never };

const database = await useTestDatabase();
let host: TestHost;
let ana: FakeCaldav;
let ben: FakeCaldav;
let club: ServerContext;
let people: PeopleExports;
const calendars = new Map<string, string>();
let dinnerKey = "";
const persons: Record<"ana" | "ben" | "cleo" | "dora", string> = {
	ana: "",
	ben: "",
	cleo: "",
	dora: "",
};

/** A time in a month, so an event is still to come whenever the test runs. */
const IN_A_MONTH = Temporal.Now.plainDateISO("UTC")
	.add({ days: 30 })
	.toPlainDateTime({ hour: 18 });

beforeAll(async () => {
	const server = (name: string) =>
		startFakeCaldav({
			username: name,
			password: "pw",
			calendars: [{ name: `${name}-cal`, displayName: `${name}-cal` }],
		});
	ana = await server("ana");
	ben = await server("ben");
	host = await createTestHost({
		database: databaseFromEnv(database.env),
		users: [
			{ id: "u-ana", name: "Ana", email: "ana@example.org", locale: "en" },
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "de" },
		],
		plugins: [
			{
				manifest: (await import("../people/manifest.ts")).default,
				server: (await import("../people/server.ts")).default as never,
				migrations: fileURLToPath(
					new URL("../people/drizzle", import.meta.url),
				),
			},
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: definePlugin({
					id: MAIL,
					version: "0.7.0",
					apiVersion: "^0.0.0",
					...names,
				}),
				server: {
					actions: {},
					setup: () => ({
						isConfigured: async () => mail.configured,
						sendMail: async (input: SentMail) => {
							if (mail.broken.has(input.to)) throw new Error("no such box");
							mail.sent.push(input);
						},
					}),
				} as never,
			},
			{
				manifest: definePlugin({
					id: CLUB,
					version: "1.0.0",
					apiVersion: "^0.0.0",
					...names,
					dependencies: { required: { [CAL]: "*", [PEOPLE]: "*" } },
				}),
				server: {
					actions: {},
					setup: (ctx: ServerContext) => {
						club = ctx;
						ctx.plugins.extend("builtin:calendar", (found) =>
							found.registerSourceKind({
								id: "training",
								label: messageReference("training"),
								defaultEnabled: true,
							}),
						);
						ctx.hooks.after("builtin:calendar/attendee.replied", (event) => {
							replies.push(event as never);
						});
					},
				} as never,
			},
		],
	});
	expect([...host.failures]).toEqual([]);
	people = club.plugins.get("builtin:people")!;
	const add = async (displayName: string, email?: string) =>
		(
			await people.createPerson({
				displayName,
				kind: "contact",
				...(email === undefined ? {} : { email }),
			})
		).personId;
	persons.ana = await add("Ana Example");
	persons.ben = await add("Ben Example");
	persons.cleo = await add("Cleo Contact", "cleo@example.net");
	persons.dora = await add("Dora Nomail");
	await people.linkPerson(persons.ana, "u-ana");
	await people.linkPerson(persons.ben, "u-ben");
	for (const [actor, caldav] of [
		[ANA, ana],
		[BEN, ben],
	] as const) {
		const username = caldav === ana ? "ana" : "ben";
		const account = await act<{
			calendars: { id: string; displayName: string }[];
		}>(
			"saveAccount",
			{
				label: "Mine",
				provider: CALDAV,
				fields: { serverUrl: caldav.url, username, password: "pw" },
			},
			actor,
		);
		const { id } = account.calendars[0]!;
		calendars.set(username, id);
		await act(
			"setCalendar",
			{ calendarId: id, push: true, isDefault: true },
			actor,
		);
	}
	await runQueued();
});
afterAll(async () => {
	await host?.close();
	await ana?.close();
	await ben?.close();
});
beforeEach(async () => {
	// What the test before left in the queue.
	mail.broken.clear();
	await runQueued();
	mail.configured = true;
	mail.sent.length = 0;
	replies.length = 0;
});

const act = async <T = unknown>(
	name: string,
	input: object,
	actor: Actor = ANA,
) =>
	(await host
		.action(CAL, name)!
		.def.handler(input as never, { db: host.db(CAL), actor } as never)) as T;

const api = () => club.plugins.get("builtin:calendar")!;

let ran = 0;
/** Delivers the outbox and runs the queued jobs until nothing new is queued. */
async function runQueued(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		// What the handlers of those events emitted.
		await host.deliverEvents();
		if (ran >= host.enqueued.length) return;
		const { name, payload } = host.enqueued[ran]!;
		ran += 1;
		const [plugin, job] = name.split("/") as [PluginId, string];
		await host.runJob(plugin, job, payload);
	}
}

/** The calendar text of the object of an event on a server, without the folds of long lines. */
const copyOn = (server: FakeCaldav, title: string) =>
	[...server.objects.values()]
		.map((item) => item.data.replaceAll("\r\n ", ""))
		.find((data) => data.includes(`SUMMARY:${title}`));

const icsOf = ({ attachments }: SentMail) =>
	new TextDecoder().decode(attachments[0]!.content).replaceAll("\r\n ", "");

/** The token of the links in a mail. */
const tokenIn = (sent: SentMail) => /token=([\w-]+)/.exec(sent.text)![1]!;

const mailTo = (address: string) =>
	mail.sent.filter(({ to }) => to === address);

const event = (
	number: number,
	details: Partial<CalendarEventInput> = {},
): CalendarEventInput => ({
	sourceKey: `${CLUB}/training:${number}`,
	title: `Training ${number}`,
	start: IN_A_MONTH,
	audience: {},
	...details,
});
const everybody = () => [
	{ personId: persons.ben },
	{ personId: persons.cleo },
	{ personId: persons.dora },
	{ address: " Guest@Example.com ", name: "Gus" },
	{ address: "plain@example.com" },
];

const invitation = (token: string | undefined) =>
	act<InvitationPageData>(
		"invitation",
		token === undefined ? {} : { token },
		NOBODY,
	);

/** Sends the form of the reply page. */
const post = async (fields: Record<string, string>) => {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) form.set(name, value);
	const { route } = host
		.surfaces(CAL)
		.routes.find(({ path }) => path === "/reply")!;
	expect(route).toMatchObject({ auth: "public", body: "form" });
	return (await route.handler(
		form as never,
		{ db: host.db(CAL), actor: NOBODY } as never,
	)) as Response;
};

describe("the event of a plugin", () => {
	it("invites each person and address once, in their language, without showing an address", async () => {
		await api().upsertEvent(
			event(1, {
				location: "Hall",
				url: "https://example.org/training",
				description: "Bring shoes",
				attendees: [...everybody(), { personId: persons.ben }],
			}),
		);
		await runQueued();
		// Dora has no address: nobody can write to her.
		expect(mail.sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"cleo@example.net",
			"guest@example.com",
			"plain@example.com",
		]);
		const [german, english] = mail.sent as [SentMail, SentMail];
		expect(german.locale).toBe("de");
		expect(german.subject).toBe("Einladung: Training 1");
		expect(english.locale).toBe("en");
		expect(english.subject).toBe("Invitation: Training 1");
		for (const line of [
			"Training 1",
			`${IN_A_MONTH.toString()} (UTC)`,
			"Where: Hall",
			"https://example.org/training",
			"Bring shoes",
			"Invited: Ben Example, Cleo Contact, Dora Nomail, Gus, Guest",
		]) {
			expect(english.text).toContain(line);
		}
		for (const reply of ["accepted", "tentative", "declined"]) {
			expect(english.text).toContain(
				`http://localhost/p/x/builtin/calendar/reply?token=${tokenIn(english)}&reply=${reply}`,
			);
		}
		const ics = icsOf(english);
		expect(ics).toContain("SCHEDULE-AGENT=NONE");
		expect(ics).toContain('CN="Ben Example"');
		expect(ics).toContain("SEQUENCE:0");
		expect(ics).not.toContain("ORGANIZER");
		// Everybody's link is their own, and nobody sees an address.
		expect(new Set(mail.sent.map(tokenIn)).size).toBe(4);
		for (const sent of mail.sent) {
			expect(sent.text + icsOf(sent)).not.toMatch(/@example\.(org|net|com)/i);
		}
	});

	it("sends nothing twice, tells of a new time and asks again, and is silent about a new description", async () => {
		const attendees = [{ personId: persons.cleo }];
		await api().upsertEvent(event(2, { attendees }));
		await runQueued();
		const [first] = mail.sent as [SentMail];
		await host.runJob(CAL, "invite", { sourceKey: event(2).sourceKey });
		expect(mail.sent).toHaveLength(1);

		await post({ token: tokenIn(first), reply: "accepted" });
		await api().upsertEvent(event(2, { attendees, description: "New" }));
		await runQueued();
		expect(mail.sent).toHaveLength(1);
		expect(await api().attendeesOf(event(2).sourceKey)).toEqual([
			{
				id: expect.any(String),
				personId: persons.cleo,
				name: "Cleo Contact",
				reply: "accepted",
			},
		]);

		// Another place is worth a mail, but the answer holds.
		await api().upsertEvent(event(2, { attendees, location: "Hall 2" }));
		await runQueued();
		expect(mail.sent[1]!.subject).toBe("Changed: Training 2");
		expect((await api().attendeesOf(event(2).sourceKey))[0]!.reply).toBe(
			"accepted",
		);
		await api().upsertEvent(
			event(2, { attendees, start: IN_A_MONTH.add({ hours: 1 }) }),
		);
		await runQueued();
		expect(mail.sent).toHaveLength(3);
		expect(tokenIn(mail.sent[2]!)).toBe(tokenIn(first));
		expect(mail.sent[2]!.idempotencyKey).not.toBe(mail.sent[1]!.idempotencyKey);
		expect((await api().attendeesOf(event(2).sourceKey))[0]).not.toHaveProperty(
			"reply",
		);
	});

	it("tells who is taken off the list, and everybody when it is cancelled", async () => {
		const { sourceKey } = event(3);
		await api().upsertEvent(event(3, { attendees: everybody() }));
		await runQueued();
		const token = tokenIn(mailTo("cleo@example.net")[0]!);
		mail.sent.length = 0;

		await api().upsertEvent(
			event(3, {
				attendees: [
					{ personId: persons.ben },
					{ address: "guest@example.com" },
				],
			}),
		);
		await runQueued();
		expect(mail.sent.map(({ to, subject }) => [to, subject])).toEqual([
			["cleo@example.net", "Cancelled: Training 3"],
			["plain@example.com", "Cancelled: Training 3"],
		]);
		expect(mail.sent[0]!.text).not.toContain("token=");
		expect(mail.sent[0]!.text).not.toContain("Ben Example");
		expect(icsOf(mail.sent[0]!)).toContain("STATUS:CANCELLED");
		expect((await invitation(token)).state).toBe("gone");
		expect(
			await host
				.db(CAL)
				.select()
				.from(attendee)
				.where(eq(attendee.sourceKey, sourceKey)),
		).toHaveLength(2);
		mail.sent.length = 0;

		await api().removeEvent(sourceKey);
		await runQueued();
		expect(mail.sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"guest@example.com",
		]);
		await host.runJob(CAL, "invite", { sourceKey });
		expect(mail.sent).toHaveLength(2);
	});

	it("ends without a word when its plugin asks for that, and tells nobody who heard nothing", async () => {
		await api().upsertEvent(
			event(4, { attendees: [{ personId: persons.cleo }] }),
		);
		await runQueued();
		mail.sent.length = 0;
		await api().removeEvent(event(4).sourceKey, { notify: false });
		await runQueued();
		expect(await api().attendeesOf(event(4).sourceKey)).toEqual([]);

		// Put on the list and taken off before the job ran.
		await api().upsertEvent(
			event(5, { attendees: [{ personId: persons.cleo }] }),
		);
		await api().upsertEvent(event(5));
		await runQueued();
		expect(mail.sent).toEqual([]);
		// An event nobody knows.
		await host.runJob(CAL, "invite", { sourceKey: `${CLUB}/training:0` });
	});

	it("shows the names to nobody who gets the event without being invited", async () => {
		await api().upsertEvent(
			event(10, {
				audience: { users: ["u-ana", "u-ben"] },
				attendees: [{ personId: persons.ben }, { personId: persons.cleo }],
			}),
		);
		await runQueued();
		expect(copyOn(ana, "Training 10")).not.toContain("ATTENDEE");
		expect(copyOn(ben, "Training 10")).toContain('CN="Cleo Contact"');
	});

	it("takes somebody off without a mail when they no longer have an address", async () => {
		const { personId } = await people.createPerson({
			displayName: "Eve Moved",
			kind: "contact",
			email: "eve@example.net",
		});
		await api().upsertEvent(event(11, { attendees: [{ personId }] }));
		await runQueued();
		await people.updatePerson(personId, { email: null });
		mail.sent.length = 0;
		await api().upsertEvent(event(11));
		await runQueued();
		expect(mail.sent).toEqual([]);
		expect(
			await host
				.db(CAL)
				.select()
				.from(attendee)
				.where(eq(attendee.sourceKey, event(11).sourceKey)),
		).toEqual([]);
	});

	it("waits until mail is set up, and skips events that are over", async () => {
		mail.configured = false;
		await api().upsertEvent(
			event(6, { attendees: [{ personId: persons.cleo }] }),
		);
		await api().upsertEvent(
			event(7, {
				start: Temporal.PlainDate.from("2026-01-02"),
				end: Temporal.PlainDate.from("2026-01-03"),
				attendees: [{ personId: persons.cleo }],
			}),
		);
		await runQueued();
		mail.configured = true;
		await host.runJob(CAL, "invite", { sourceKey: event(6).sourceKey });
		await host.runJob(CAL, "invite", { sourceKey: event(7).sourceKey });
		expect(mail.sent.map(({ subject }) => subject)).toEqual([
			"Invitation: Training 6",
		]);
	});

	it("still writes to the others when one address fails, and tries that one again", async () => {
		mail.broken.add("cleo@example.net");
		await api().upsertEvent(
			event(8, {
				attendees: [{ personId: persons.cleo }, { personId: persons.ben }],
			}),
		);
		await expect(runQueued()).rejects.toThrow("no such box");
		expect(mail.sent.map(({ to }) => to)).toEqual(["ben@example.org"]);
		mail.broken.clear();
		await host.runJob(CAL, "invite", { sourceKey: event(8).sourceKey });
		expect(mail.sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"cleo@example.net",
		]);
	});

	it.each([
		["an unknown person", [{ personId: "P-none" }], "error_attendee_unknown"],
		["a wrong address", [{ address: "a@b" }], "error_attendee_address"],
		[
			"too many",
			Array.from({ length: 1001 }, (_, n) => ({
				address: `a${n}@example.org`,
			})),
			"error_too_many_attendees",
		],
	])("is refused with %s on the list", async (_name, attendees, reason) => {
		await expect(api().upsertEvent(event(9, { attendees }))).rejects.toThrow(
			reason,
		);
	});
});

describe("the link of a mail", () => {
	it("shows the event and stores the answer only when the form is sent", async () => {
		await api().upsertEvent(
			event(20, {
				start: IN_A_MONTH.toPlainDate(),
				location: "Hall",
				url: "https://example.org/20",
				description: "Bring shoes",
				attendees: [
					{ address: "guest@example.com", name: "Gus" },
					{ personId: persons.ben },
				],
			}),
		);
		await runQueued();
		const token = tokenIn(mailTo("guest@example.com")[0]!);
		const page = await invitation(token);
		expect(page).toEqual({
			differing: [],
			state: "open",
			title: "Training 20",
			when: `All day, ${IN_A_MONTH.toPlainDate().toString()}`,
			location: "Hall",
			url: "https://example.org/20",
			description: "Bring shoes",
			name: "Gus",
			attendees: [
				{ id: expect.any(String), name: "Gus" },
				{ id: expect.any(String), personId: persons.ben, name: "Ben Example" },
			],
		});

		const answer = await post({ token, reply: "tentative" });
		expect(answer.status).toBe(303);
		expect(answer.headers.get("location")).toBe(
			`/p/x/builtin/calendar/reply?token=${token}&done=1`,
		);
		expect(await invitation(token)).toMatchObject({ reply: "tentative" });
		// The same answer again is none.
		await post({ token, reply: "tentative" });
		await runQueued();
		expect(replies).toEqual([
			{ sourceKey: event(20).sourceKey, reply: "tentative" },
		]);
	});

	it.each([
		["one day", 0, "All day, <first>"],
		["several days", 2, "All day, <first> to <last>"],
	])("names %s of an all-day event with an end", async (_name, days, when) => {
		const first = IN_A_MONTH.toPlainDate();
		const last = first.add({ days });
		await api().upsertEvent(
			event(22 + days, {
				start: first,
				end: last,
				attendees: [{ personId: persons.cleo }],
			}),
		);
		await runQueued();
		expect((await invitation(tokenIn(mail.sent[0]!))).when).toBe(
			when.replace("<first>", String(first)).replace("<last>", String(last)),
		);
	});

	it("leads nowhere without a valid token, and takes no answer once the event is cancelled", async () => {
		expect(await invitation(undefined)).toEqual({
			state: "gone",
			differing: [],
			attendees: [],
		});
		expect((await invitation("wrong")).state).toBe("gone");
		expect(
			(await post({ token: "wrong", reply: "accepted" })).headers.get(
				"location",
			),
		).toBe("/p/x/builtin/calendar/reply?token=wrong");
		expect((await post({ token: "wrong", reply: "perhaps" })).status).toBe(400);

		await api().upsertEvent(
			event(21, {
				// Only an address of the web becomes a link.
				url: "ftp://example.org/21",
				attendees: [{ personId: persons.cleo }],
			}),
		);
		await runQueued();
		const token = tokenIn(mail.sent[0]!);
		expect(await invitation(token)).not.toHaveProperty("url");
		await api().upsertEvent(
			event(21, {
				status: "cancelled",
				attendees: [{ personId: persons.cleo }],
			}),
		);
		expect((await invitation(token)).state).toBe("over");
		await post({ token, reply: "accepted" });
		expect(await invitation(token)).not.toHaveProperty("reply");
	});
});

describe("an event somebody creates in their calendar", () => {
	const create = (title: string, input: object = {}) =>
		act<{ sourceKey: string; href: string }>("createEvent", {
			calendarId: calendars.get("ana"),
			title,
			start: IN_A_MONTH.toString(),
			allDay: false,
			...input,
		});
	type Lists = {
		invited: { id: string; title: string; start: string; reply?: string }[];
		created: { title: string; calendarName?: string; attendees: object[] }[];
	};
	const lists = (actor: Actor) => act<Lists>("invitations", {}, actor);

	it("invites people, the members of groups and addresses, and reaches the calendars of those with an account", async () => {
		const { groupId } = await people.createGroup({
			handle: "team",
			displayName: "Team",
		});
		await people.setMembers(groupId, [{ personId: persons.cleo }]);
		const { sourceKey } = await create("Dinner", {
			location: "Canteen",
			end: IN_A_MONTH.add({ hours: 2 }).toString(),
			people: [persons.ben],
			groups: [groupId],
			addresses: [
				{ address: "guest@example.com", name: "Gus" },
				{ address: "plain@example.com" },
			],
		});
		dinnerKey = sourceKey;
		await runQueued();
		expect(mail.sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"cleo@example.net",
			"guest@example.com",
			"plain@example.com",
		]);
		for (const server of [ana, ben]) {
			expect(copyOn(server, "Dinner")).toContain('CN="Cleo Contact"');
		}

		const { created } = await lists(ANA);
		expect(created).toEqual([
			{
				sourceKey,
				title: "Dinner",
				start: IN_A_MONTH.toString(),
				end: IN_A_MONTH.add({ hours: 2 }).toString(),
				allDay: false,
				location: "Canteen",
				calendarName: "ana-cal",
				attendees: ["Ben Example", "Cleo Contact", "Gus", "Guest"].map((name) =>
					expect.objectContaining({ name }),
				),
			},
		]);
		expect((await lists(ANA)).invited).toEqual([]);
		const { invited } = await lists(BEN);
		const dinner = invited.find(({ title }) => title === "Dinner")!;

		// Ben accepts: his answer shows in both copies, and to Ana.
		await act("reply", { id: dinner.id, reply: "accepted" }, BEN);
		await runQueued();
		expect(replies).toEqual([
			{ sourceKey, personId: persons.ben, reply: "accepted" },
		]);
		for (const server of [ana, ben]) {
			expect(copyOn(server, "Dinner")).toMatch(
				/PARTSTAT=ACCEPTED[^\n]*Ben Example/,
			);
		}
		expect((await lists(BEN)).invited).toContainEqual(
			expect.objectContaining({ title: "Dinner", reply: "accepted" }),
		);

		// He declines: his calendar no longer has it, hers keeps it.
		await act("reply", { id: dinner.id, reply: "declined" }, BEN);
		await runQueued();
		expect(copyOn(ben, "Dinner")).toBeUndefined();
		expect(copyOn(ana, "Dinner")).toMatch(/PARTSTAT=DECLINED/);

		// Nobody answers for somebody else.
		await expect(
			act("reply", { id: dinner.id, reply: "accepted" }, ANA),
		).rejects.toThrow(ActionAbort);
	});

	it("is in the feed of an attendee, with the names", async () => {
		await create("Fed", { people: [persons.ben] });
		await runQueued();
		const { url } = await act<{ url: string }>("rotateFeed", {}, BEN);
		const { route } = host
			.surfaces(CAL)
			.routes.find(({ path }) => path === "/feed/:file")!;
		const answer = (await route.handler(
			undefined as never,
			{
				db: host.db(CAL),
				actor: NOBODY,
				params: { file: url.split("/").at(-1)! },
				headers: new Headers(),
			} as never,
		)) as Response;
		const body = (await answer.text()).replaceAll("\r\n ", "");
		expect(body).toContain("SUMMARY:Fed");
		expect(body).toContain('CN="Ben Example"');
	});

	it("shows an all-day event with its dates, and none that is over", async () => {
		await create("Trip", {
			start: IN_A_MONTH.toPlainDate().toString(),
			allDay: true,
		});
		await create("Long ago", {
			start: "2026-01-02",
			allDay: true,
			people: [persons.ben],
		});
		expect((await lists(BEN)).invited.map(({ title }) => title)).not.toContain(
			"Long ago",
		);
		const { created } = await lists(ANA);
		expect(created).toContainEqual(
			expect.objectContaining({
				title: "Trip",
				start: IN_A_MONTH.toPlainDate().toString(),
			}),
		);
		expect(created.map(({ title }) => title)).not.toContain("Long ago");
	});

	it("is refused for a wrong address, and after too many events with outside addresses", async () => {
		const outside = (address: string) =>
			create("Mass", { addresses: [{ address }] });
		await expect(outside("nobody")).rejects.toThrow("error_attendee_address");
		await expect(create("Lost", { people: ["P-none"] })).rejects.toThrow(
			"error_attendee_unknown",
		);
		const attempts = async () => {
			for (let n = 0; n <= 20; n += 1) await outside(`a${n}@example.org`);
		};
		await expect(attempts()).rejects.toThrow("error_too_many_invitations");
		await runQueued();
	});

	it("knows no invitations of somebody who is not in the directory", async () => {
		const stranger = { kind: "user", id: "u-new" } as const;
		expect(await lists(stranger)).toEqual({ invited: [], created: [] });
		await expect(
			act("reply", { id: "any", reply: "accepted" }, stranger),
		).rejects.toThrow("error_invitation_over");
	});

	it("stays in the lists when its calendar is gone", async () => {
		const { sourceKey } = await create("Orphan");
		await host
			.db(CAL)
			.update(sourceEvent)
			.set({ calendarId: null })
			.where(eq(sourceEvent.sourceKey, sourceKey));
		const orphan = (await lists(ANA)).created.find(
			({ title }) => title === "Orphan",
		);
		expect(orphan).not.toHaveProperty("calendarName");
	});

	it("gets no changes in a calendar that no longer receives events, but stays there", async () => {
		const { sourceKey } = await create("Kept", { people: [persons.ben] });
		await runQueued();
		const push = (on: boolean) =>
			host
				.db(CAL)
				.update(calendar)
				.set({ push: on, isDefault: on })
				.where(eq(calendar.id, calendars.get("ana")!));
		await push(false);
		const found = (await lists(BEN)).invited.find(
			({ title }) => title === "Kept",
		)!;
		await act("reply", { id: found.id, reply: "accepted" }, BEN);
		await runQueued();
		await push(true);
		expect(copyOn(ana, "Kept")).toContain("PARTSTAT=NEEDS-ACTION");
		expect(copyOn(ben, "Kept")).toContain("PARTSTAT=ACCEPTED");
		expect(
			await host
				.db(CAL)
				.select()
				.from(link)
				.where(eq(link.sourceKey, sourceKey)),
		).toHaveLength(2);
	});
});

describe("people who change", () => {
	it("follows a merge, keeping the answer, and forgets who is forgotten", async () => {
		const add = async (displayName: string) =>
			(await people.createPerson({ displayName, kind: "guest" })).personId;
		const twin = await add("Cleo C.");
		const other = await add("Otto Old");
		for (const [number, ids] of [
			[40, [twin, persons.cleo]],
			[41, [twin]],
			[42, [persons.cleo, twin]],
		] as const) {
			await api().upsertEvent(
				event(number, {
					attendees: [...ids, other].map((personId) => ({ personId })),
				}),
			);
		}
		await runQueued();
		const db = host.db(CAL);
		const answered = (await api().attendeesOf(event(40).sourceKey)).find(
			({ personId }) => personId === twin,
		)!;
		await db
			.update(attendee)
			.set({ reply: "accepted" })
			.where(eq(attendee.id, answered.id));

		await people.mergePeople({
			fromPersonId: twin,
			intoPersonId: persons.cleo,
		});
		await people.forgetPerson(other, { overrideReason: "asked" });
		await runQueued();
		const left = async (number: number) =>
			(await api().attendeesOf(event(number).sourceKey)).map(
				({ personId, reply }) => [personId, reply],
			);
		expect(await left(40)).toEqual([[persons.cleo, "accepted"]]);
		expect(await left(41)).toEqual([[persons.cleo, undefined]]);
		expect(await left(42)).toEqual([[persons.cleo, undefined]]);
	});

	it("shows somebody the directory no longer knows as a guest", async () => {
		await api().upsertEvent(
			event(43, { attendees: [{ personId: persons.dora }] }),
		);
		await host
			.db(CAL)
			.update(attendee)
			.set({ personId: "P-gone" })
			.where(eq(attendee.sourceKey, event(43).sourceKey));
		expect(await api().attendeesOf(event(43).sourceKey)).toEqual([
			{ id: expect.any(String), personId: "P-gone", name: "Guest" },
		]);
	});

	it("tells who is invited when an account is deleted, and keeps nothing of its events", async () => {
		await runQueued();
		mail.sent.length = 0;
		const own = () =>
			host
				.db(CAL)
				.select()
				.from(sourceEvent)
				.where(eq(sourceEvent.kind, "event"));
		expect((await own()).length).toBeGreaterThan(0);
		// One of them is over by now, and nobody is told of its end.
		await host
			.db(CAL)
			.update(sourceEvent)
			.set({
				payload: { title: "Fed", start: "2026-01-02T10:00:00", allDay: false },
			})
			.where(eq(sourceEvent.kind, "event"));
		await host
			.db(CAL)
			.update(sourceEvent)
			.set({
				payload: {
					title: "Dinner",
					start: IN_A_MONTH.toString(),
					allDay: false,
				},
			})
			.where(eq(sourceEvent.sourceKey, dinnerKey));
		await host.hooks.run(
			"user.deleted",
			{ userId: "u-ana" },
			{ tx: {} as never },
		);
		await runQueued();
		expect(mail.sent.map(({ to, subject }) => [to, subject])).toEqual([
			["ben@example.org", "Abgesagt: Dinner"],
			["cleo@example.net", "Cancelled: Dinner"],
			["guest@example.com", "Cancelled: Dinner"],
			["plain@example.com", "Cancelled: Dinner"],
		]);
		// An orphan whose calendar was gone before stays, without its creator.
		const left = await own();
		expect(left.map(({ createdBy, removed }) => [createdBy, removed])).toEqual([
			[null, false],
		]);
	});
});
