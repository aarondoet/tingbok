import {
	definePlugin,
	type PluginExports,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
	ballotsPlugin,
	blankPapers,
	blindedOf,
	type Paper,
	signPapers,
} from "../../tests/helpers/ballots.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { minutesPlugins } from "../../tests/helpers/minutes.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import type { declared } from "./actions.ts";
import manifest from "./manifest.ts";
import { LIST_MAX } from "./reading.ts";
import { participant, poll } from "./schema.ts";
import server from "./server.ts";
import { PEOPLE_MAX } from "./types.ts";

const ID = "tingbok:polls" as PluginId;
const BALLOTS = "tingbok:ballots" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const BASE = "https://t.example.org";

const SYSTEM: ActorRef = { kind: "system" };
const user = (id: string): ActorRef => ({ kind: "user", id });
/** Edits the protocols of the board, and is nobody in the directory. */
const EDITOR = user("editor");
const ADA = user("ada");
const BEN = user("ben");
const STRANGER = user("stranger");
const NOBODY: ActorRef = { kind: "anonymous" };

const { env } = await useTestDatabase();
useLocale("en");

// -- What the plugin uses of the plugins it can do without --------------------------------------------------

const small = (
	id: string,
	version: string,
	setup: (ctx: ServerContext) => unknown,
): TestPlugin => ({
	manifest: definePlugin({
		id: id as PluginId,
		version,
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
	}),
	server: { actions: {}, setup } as never,
});

type Mail = Parameters<PluginExports["builtin:mail"]["sendMail"]>[0];
let mails: Mail[] = [];
let mailWorks = true;
const mail = small("builtin:mail", "0.7.0", () => ({
	isConfigured: async () => mailWorks,
	sendMail: async (input: Mail) => {
		const duplicate = mails.some(
			({ idempotencyKey }) => idempotencyKey === input.idempotencyKey,
		);
		if (!duplicate) mails.push(input);
		return { deliveryId: "d", state: "queued", duplicate };
	},
}));
let events: { event: Record<string, unknown>; actor: ActorRef }[] = [];
let refuseEvents = false;
const calendar = small("builtin:calendar", "0.11.0", (ctx) => ({
	registerSourceKind: () => undefined,
	createEvent: async (event: Record<string, unknown>) => {
		if (refuseEvents) throw new Error("No such calendar");
		events.push({ event, actor: ctx.actor() });
		return { sourceKey: `event-${events.length}`, href: "" };
	},
	buildICS: ([entry]: {
		event: { title: string; start: unknown; end?: unknown };
		zone: string;
	}[]) =>
		`${entry!.event.title} ${String(entry!.event.start)} ${String(entry!.event.end)} ${entry!.zone}`,
}));
/** Whom the meetings plugin invited, by protocol. */
let invited: Record<string, string[]> = {};
const meetings = small("builtin:meetings", "0.12.0", () => ({
	repliesOf: async (id: string) =>
		(invited[id] ?? []).map((personId) => ({ personId })),
}));

const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};
const attendance = small("builtin:attendance", "0.9.0", () => ({
	electorateNow: async () => [],
}));
const required = [...minutesPlugins, attendance, ballotsPlugin, plugin];
const all = [...required, mail, calendar, meetings];

for (const check of conformanceChecks({
	plugins: all,
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

const options = {
	database: databaseFromEnv(env),
	baseUrl: BASE,
	timeZone: "Europe/Berlin",
	protocols: [],
	protocolAccess: { internal: ["ada"], edit: ["editor"] },
	types: [
		{ id: "board", name: "Board" },
		{ id: "club", name: "Club" },
	],
	users: ["editor", "ada", "ben", "stranger", "leaver"].map((id) => ({
		id,
		name: `Account ${id}`,
		email: `${id}@account.example`,
		locale: id === "ben" ? "de" : "en",
	})),
	permits: (
		actor: { kind: string; id?: string },
		permission: string,
		resource?: { typeId?: string },
	) => {
		const isEditor = ["editor", "ada", "leaver"].includes(actor.id ?? "");
		if (permission === "tingbok:polls.create") return isEditor;
		if (permission === "core:protocol.create") {
			return isEditor && resource?.typeId === "board";
		}
		return true;
	},
};
const host: TestHost = await createTestHost({
	plugins: all,
	...options,
} as never);
afterAll(() => host.close());
it("starts with everything it can use", () => {
	expect([...host.failures]).toEqual([]);
	// The list takes no parameters, so it has to load without any.
	expect(server.pages).toMatchObject({ "/": { initial: "list" } });
});

/** The time of the plugins; a test moves on from there. */
const NOON = Temporal.Instant.from("2027-03-20T11:00:00Z");
let now = NOON;
vi.spyOn(Temporal.Now, "instant").mockImplementation(() => now);

const people = <T>(
	fn: (exports: PluginExports["builtin:people"]) => Promise<T>,
) =>
	host.as(SYSTEM, () =>
		fn(host.exportsOf(PEOPLE) as PluginExports["builtin:people"]),
	);
const guest = async (name: string, more: object = {}) =>
	(
		await people((directory) =>
			directory.createPerson({ displayName: name, kind: "contact", ...more }),
		)
	).personId;
/** Ada and Ben have accounts, Cleo has a mail address only, Dora has neither. */
const ada = await guest("Ada Adler", { email: "ada@x.example" });
const ben = await guest("Ben Brandt", {
	email: "ben@x.example",
	reminders: false,
});
const cleo = await guest("Cleo Curie", { email: "cleo@x.example" });
const dora = await guest("Dora Dorn");
await people((directory) => directory.linkPerson(ada, "ada"));
await people((directory) => directory.linkPerson(ben, "ben"));
const { groupId: trio } = await people((directory) =>
	directory.createGroup({ handle: "trio", displayName: "Trio" }),
);
await people((directory) =>
	directory.setMembers(
		trio,
		[ada, ben, cleo].map((personId) => ({ personId })),
	),
);

type Outputs = {
	[N in keyof typeof declared]: (typeof declared)[N]["output"] extends {
		"~types"?: { output: infer O } | undefined;
	}
		? O
		: never;
};
async function call<N extends keyof typeof declared>(
	actor: ActorRef,
	name: N,
	input: Record<string, unknown> = {},
): Promise<Outputs[N]> {
	return (await host.as(actor, () =>
		host.db(ID).transaction(async (tx) =>
			host.action(ID, name)!.def.handler(input as never, {
				db: tx,
				actor: actor as never,
			}),
		),
	)) as Outputs[N];
}

/** Lets the outbox run dry: what the plugin reports, and what others report about it. */
async function settle() {
	for (let round = 0; round < 4; round += 1) await host.deliverEvents();
}
const MONDAY = { start: "2027-04-05T18:00", end: "2027-04-05T20:00" };
const FRIDAY = { start: "2027-04-09T18:00" };
const DATES = {
	kind: "dates",
	title: "Summer party",
	body: "Where and when?",
	options: [MONDAY, FRIDAY],
	anonymous: false,
	multiple: false,
	open: true,
	people: [`group:${trio}`],
	addresses: [],
	link: false,
};
const QUESTION = {
	...DATES,
	kind: "question",
	title: "Drinks",
	options: [{ label: "Tea" }, { label: "Coffee" }],
};
async function started(
	more: Record<string, unknown> = {},
	actor = EDITOR,
): Promise<string> {
	const answer = await call(actor, "create", { ...DATES, ...more });
	expect(answer).toEqual({ id: expect.any(String) });
	await settle();
	return answer.id!;
}
const question = (more: Record<string, unknown> = {}) =>
	started({ ...QUESTION, ...more });
const see = async (actor: ActorRef, id: string) =>
	(await call(actor, "poll", { id })).poll;
const seeBy = async (token: string) =>
	(await call(NOBODY, "linked", { token })).poll;
const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;
/** The token of the personal link in the newest mail to somebody. */
const tokenIn = (address: string) =>
	tokenOf(
		mails.findLast(({ to }) => to === address)!.text!.match(/https:\S+/)![0],
	);
const linkOf = async (id: string) => tokenOf((await see(EDITOR, id))!.link!);
const both = (first: string, second: string) => ({ o1: first, o2: second });
const answer = (actor: ActorRef, id: string, answers: object) =>
	call(actor, "answer", { id, answers });
const answerBy = (token: string, answers: object) =>
	call(NOBODY, "answer", { token, answers });
const subjects = () =>
	mails.map(({ to, subject }) => `${to}: ${subject}`).sort();
const jobs = (name: string, id: string) =>
	host.enqueued.filter((job) => job.name === `${ID}/${name}` && job.key === id);
const rows = () => host.db(ID).select().from(poll);

beforeEach(async () => {
	now = NOON;
	mailWorks = true;
	refuseEvents = false;
	invited = {};
	await settle();
	await host.admin`DELETE FROM plugin_tingbok_polls.poll`;
	mails = [];
	events = [];
	host.clock.advance({ hours: 2 });
});

describe("starting a poll", () => {
	it("asks everybody once, with a personal link only for those without an account", async () => {
		const id = await started({
			people: [`group:${trio}`, `person:${ada}`, `person:${dora}`],
			addresses: [
				{ address: "Emil@x.example", name: "Emil" },
				{ address: "emil@x.example" },
				{ address: "fay@x.example", name: "Fay Fox" },
			],
			deadline: "2027-03-28T18:00",
		});
		expect(subjects()).toEqual([
			"ada@account.example: Poll: Summer party",
			"ben@account.example: Umfrage: Summer party",
			"cleo@x.example: Poll: Summer party",
			"emil@x.example: Poll: Summer party",
			"fay@x.example: Poll: Summer party",
		]);
		const to = (address: string) =>
			mails.find((entry) => entry.to === address)!.text!;
		expect(to("ada@account.example")).toContain(
			`${BASE}/x/tingbok/polls/poll?id=`,
		);
		expect(to("ada@account.example")).toContain("Account editor asks");
		expect(to("ada@account.example")).toMatch(/March 28, 2027.*Europe\/Berlin/);
		expect(to("ada@account.example")).not.toContain("only for you");
		expect(to("cleo@x.example")).toContain("/p/x/tingbok/polls/answer?token=");
		expect(to("cleo@x.example")).toContain("only for you");
		// A mail leaves the instance, so it does not hold the text.
		for (const { text } of mails) expect(text).not.toContain("Where and when");
		const view = (await see(EDITOR, id))!;
		expect(view.people!.map(({ name }) => name)).toEqual([
			"Ada Adler",
			"Ben Brandt",
			"Cleo Curie",
			"Dora Dorn",
			"emil@x.example",
			"Fay Fox <fay@x.example>",
		]);
		expect(
			view.people!.filter((one) => one.unreachable).map(({ name }) => name),
		).toEqual(["Dora Dorn"]);
		// The day before the deadline is before the clocks change.
		expect(jobs("remind", id)[0]).toMatchObject({ payload: { id } });
		expect(jobs("end", id)).toHaveLength(1);
	});

	it("is refused when something is missing or wrong", async () => {
		const create = (more: object) =>
			call(EDITOR, "create", { ...DATES, ...more });
		expect(await create({ title: "" })).toEqual({ problem: "title" });
		expect(await create({ options: [MONDAY] })).toEqual({
			problem: "options-few",
		});
		for (const deadline of ["soon", "2027-03-20T12:00"])
			expect(await create({ deadline }), deadline).toEqual({
				problem: "deadline",
			});
		expect(await create({ people: [] })).toEqual({ problem: "nobody" });
		expect(await create({ people: ["person:P-0"] })).toEqual({
			problem: "person",
		});
		expect(await create({ people: ["x"] })).toEqual({ problem: "person" });
		const addresses = Array.from({ length: PEOPLE_MAX }, (_, at) => ({
			address: `a${at}@x.example`,
		}));
		expect(await create({ addresses })).toEqual({ problem: "too-many-people" });
		// An anonymous question has no link for everybody, so somebody must be asked.
		expect(
			await create({ ...QUESTION, people: [], link: true, anonymous: true }),
		).toEqual({ problem: "nobody" });
		expect(await rows()).toEqual([]);
	});

	it("is possible a limited number of times in an hour", async () => {
		const create = () =>
			call(EDITOR, "create", { ...DATES, people: [], link: true });
		for (let at = 0; at < 20; at += 1)
			expect(await create()).toHaveProperty("id");
		expect(await create()).toEqual({ problem: "too-many-polls" });
		expect(await rows()).toHaveLength(20);
	});

	it("offers the organiser as somebody to ask", async () => {
		expect(await call(ADA, "form")).toEqual({
			timeZone: "Europe/Berlin",
			mail: true,
			self: { value: `person:${ada}`, label: "Ada Adler" },
		});
		mailWorks = false;
		expect(await call(EDITOR, "form")).toEqual({
			timeZone: "Europe/Berlin",
			mail: false,
		});
	});

	it("works without mail", async () => {
		mailWorks = false;
		const id = await started({ deadline: "2027-03-28T18:00" });
		await host.runJob(ID, "end", { id });
		await settle();
		expect(mails).toEqual([]);
		expect((await see(ADA, id))!.state).toBe("ended");
	});

	it("writes in the language of the organiser to somebody it only has the address of", async () => {
		const id = await started({
			people: [],
			addresses: [{ address: "emil@x.example" }],
		});
		const again = async () => {
			mails = [];
			await host.admin`INSERT INTO plugin_tingbok_polls._outbox (name, payload) VALUES ('tingbok:polls/poll.started', ${host.admin.json({ pollId: id })})`;
			await settle();
			return subjects();
		};
		await host.db(ID).update(poll).set({ ownerId: "ben" });
		expect(await again()).toEqual(["emil@x.example: Umfrage: Summer party"]);
		await host.db(ID).update(poll).set({ ownerId: "former" });
		expect(await again()).toEqual(["emil@x.example: Poll: Summer party"]);
		expect(mails[0]!.text).toContain("Somebody who is no longer");
		expect((await seeBy(tokenIn("emil@x.example")))!.organiser).toBe(
			"Somebody who is no longer in the directory",
		);
	});
});

describe("answering", () => {
	it("is possible with an account or a personal link, and the last answer counts", async () => {
		const id = await started();
		const token = tokenIn("cleo@x.example");
		expect(await answer(ADA, id, both("yes", "no"))).toEqual({});
		expect(await answer(ADA, id, both("maybe", "yes"))).toEqual({});
		expect(await answerBy(token, both("no", "yes"))).toEqual({});
		expect(await answer(BEN, id, { o1: "yes" })).toEqual({
			problem: "incomplete",
		});
		for (const refused of [
			answer(STRANGER, id, both("yes", "yes")),
			answer(NOBODY, id, both("yes", "yes")),
			answerBy("wrong", both("yes", "yes")),
			answer(ADA, "elsewhere", both("yes", "yes")),
			call(ADA, "answer", { answers: both("yes", "yes") }),
		])
			expect(await refused).toEqual({ problem: "gone" });
		const view = (await seeBy(token))!;
		expect(view).toMatchObject({
			own: both("no", "yes"),
			mayAnswer: true,
			joining: false,
			mine: false,
			counts: { o1: { yes: 0, maybe: 1 }, o2: { yes: 2, maybe: 0 } },
		});
		expect(view.people).toEqual([
			expect.objectContaining({
				name: "Ada Adler",
				answers: both("maybe", "yes"),
			}),
			expect.objectContaining({ name: "Cleo Curie" }),
		]);
		// Who is missing, and the shared link, are for the organiser.
		expect((await see(EDITOR, id))!.people).toHaveLength(3);
		expect(view).not.toHaveProperty("link");
	});

	it("is over at the deadline, also before the job ran", async () => {
		const id = await started({ deadline: "2027-03-28T18:00" });
		now = Temporal.Instant.from("2027-03-28T15:59:59Z");
		expect(await answer(ADA, id, both("yes", "no"))).toEqual({});
		// 18:00 is an hour earlier than it was before the clocks changed that night.
		now = Temporal.Instant.from("2027-03-28T16:00:00Z");
		expect(await answer(ADA, id, both("no", "no"))).toEqual({
			problem: "over",
		});
		expect((await call(ADA, "list")).polls[0]).toMatchObject({
			state: "ended",
			waiting: false,
		});
		// Whoever looks ends it.
		expect((await see(ADA, id))!.state).toBe("ended");
		expect((await rows())[0]!.endedAt).not.toBeNull();
		await settle();
		mails = mails.filter(({ subject }) => !subject.startsWith("Poll:"));
		await host.runJob(ID, "end", { id });
		await settle();
		expect(subjects()).toContain(
			"editor@account.example: Your poll is over: Summer party",
		);
		expect(mails.filter(({ to }) => to.startsWith("editor@"))).toHaveLength(1);
	});

	it("reminds those who are missing and take reminders, the day before", async () => {
		const id = await started({
			deadline: "2027-03-28T18:00",
			addresses: [{ address: "emil@x.example" }, { address: "fay@x.example" }],
		});
		await answerBy(tokenIn("fay@x.example"), both("yes", "yes"));
		mails = [];
		await host.runJob(ID, "remind", { id });
		// Ben takes no reminders.
		expect(subjects()).toEqual([
			"ada@account.example: Your answer is missing: Summer party",
			"cleo@x.example: Your answer is missing: Summer party",
			"emil@x.example: Your answer is missing: Summer party",
		]);
		expect(tokenIn("emil@x.example")).toMatch(/^[\w-]{32}$/);
		mails = [];
		await call(EDITOR, "end", { id });
		await host.runJob(ID, "remind", { id });
		await host.runJob(ID, "remind", { id: "gone" });
		expect(mails).toEqual([]);
	});

	it("does not remind of a deadline that is less than a day away", async () => {
		const id = await started({ deadline: "2027-03-21T10:00" });
		expect(jobs("end", id)).toHaveLength(1);
		expect(jobs("remind", id)).toEqual([]);
	});
});

describe("who sees what", () => {
	it("a poll does not exist for anybody who is not asked", async () => {
		const id = await started({ people: [`person:${ada}`] });
		for (const actor of [BEN, STRANGER, NOBODY])
			expect(await see(actor, id)).toBeUndefined();
		expect(await call(ADA, "poll")).toEqual({});
		expect(await call(NOBODY, "linked")).toEqual({});
		expect(await seeBy(id)).toBeUndefined();
		expect((await call(STRANGER, "list")).polls).toEqual([]);
	});

	it("only the organiser sees the answers when the poll is not open", async () => {
		const id = await started({
			open: false,
			addresses: [{ address: "emil@x.example", name: "Emil" }],
		});
		await answer(ADA, id, both("yes", "no"));
		await answerBy(tokenIn("emil@x.example"), both("no", "no"));
		for (const view of [
			await see(ADA, id),
			await seeBy(tokenIn("cleo@x.example")),
		]) {
			expect(view).not.toHaveProperty("people");
			expect(view).not.toHaveProperty("counts");
			expect(view).not.toHaveProperty("turnout");
		}
		expect((await see(EDITOR, id))!.counts!["o1"]).toEqual({
			yes: 1,
			maybe: 0,
		});
		await call(EDITOR, "end", { id });
		expect(await see(ADA, id)).not.toHaveProperty("counts");
	});

	it("mail addresses are for the organiser alone", async () => {
		const id = await started({
			addresses: [
				{ address: "emil@x.example" },
				{ address: "fay@x.example", name: "Fay" },
			],
		});
		await answerBy(tokenIn("emil@x.example"), both("yes", "no"));
		await answerBy(tokenIn("fay@x.example"), both("yes", "no"));
		const seen = (await see(ADA, id))!;
		expect(seen.people!.map(({ name }) => name)).toEqual(["Fay", "Guest"]);
		expect(JSON.stringify(seen)).not.toContain("x.example");
	});

	it("the numbers of a question wait for its end, and the names for the organiser's leave", async () => {
		const id = await question({ multiple: true });
		await answer(ADA, id, both("yes", "yes"));
		await answer(BEN, id, { o1: "yes" });
		for (const key of ["counts", "people"])
			expect(await see(ADA, id)).not.toHaveProperty(key);
		expect((await see(EDITOR, id))!.counts!["o1"]!.yes).toBe(2);
		mails = [];
		expect(await call(ADA, "end", { id })).toEqual({ done: false });
		expect(await call(EDITOR, "end", { id })).toEqual({ done: true });
		expect(await call(EDITOR, "end", { id })).toEqual({ done: false });
		await settle();
		// Everybody who was asked learns that the result is there; the organiser ended it and knows.
		expect(subjects()).toEqual([
			"ada@account.example: Result of the poll: Drinks",
			"ben@account.example: Ergebnis der Umfrage: Drinks",
			"cleo@x.example: Result of the poll: Drinks",
		]);
		expect(await see(ADA, id)).toMatchObject({
			state: "ended",
			counts: { o1: { yes: 2 }, o2: { yes: 1 } },
			people: [{ name: "Ada Adler" }, { name: "Ben Brandt" }],
		});
		const closed = await question({ open: false });
		await answer(ADA, closed, { o1: "yes" });
		await call(EDITOR, "end", { id: closed });
		const view = (await see(ADA, closed))!;
		expect(view.counts!["o1"]!.yes).toBe(1);
		expect(view).not.toHaveProperty("people");
	});

	it("the list holds the polls somebody runs or is asked in, open ones first", async () => {
		const first = await started({ title: "First" });
		now = now.add({ minutes: 1 });
		const second = await started({ title: "Second" }, ADA);
		now = now.add({ minutes: 1 });
		const third = await started({
			title: "Third",
			deadline: "2027-03-28T18:00",
			people: [`person:${ben}`],
		});
		await call(ADA, "end", { id: second });
		await answer(ADA, first, both("yes", "no"));
		const listed = async (actor: ActorRef) => {
			const { polls, more, mayCreate } = await call(actor, "list");
			expect(more).toBe(false);
			return [
				mayCreate,
				...polls.map(({ id, state, mine, waiting }) => [
					id,
					state,
					mine,
					waiting,
				]),
			];
		};
		expect(await listed(ADA)).toEqual([
			true,
			[first, "open", false, false],
			[second, "ended", true, false],
		]);
		expect(await listed(BEN)).toEqual([
			false,
			[third, "open", false, true],
			[first, "open", false, true],
			[second, "ended", false, false],
		]);
		expect(await listed(EDITOR)).toEqual([
			true,
			[third, "open", true, false],
			[first, "open", true, false],
		]);
		const [row] = await rows();
		await host
			.db(ID)
			.insert(poll)
			.values(
				Array.from({ length: LIST_MAX }, (_, at) => ({
					...row!,
					id: `more-${at}`,
					ownerId: "stranger",
				})),
			);
		expect((await call(STRANGER, "list")).more).toBe(false);
		await host
			.db(ID)
			.insert(poll)
			.values({
				...row!,
				id: "one-more",
				ownerId: "stranger",
			});
		const long = await call(STRANGER, "list");
		expect(long.polls).toHaveLength(LIST_MAX);
		expect(long.more).toBe(true);
	});

	it("the navigation shows the page once there is a poll, and always to whoever may start one", async () => {
		const isShown = (actor: ActorRef) => {
			const { predicate } = host
				.availabilityPredicates()
				.find(({ key }) => key === `${ID}/used`)!;
			return host.as(actor, () => predicate(actor as never));
		};
		// The answer is kept for a while.
		host.clock.advance({ minutes: 5 });
		expect(await isShown(EDITOR)).toBe(true);
		expect(await isShown(BEN)).toBe(false);
		await started();
		expect(await isShown(BEN)).toBe(true);
		expect(await isShown(NOBODY)).toBe(false);
	});
});

describe("the link for everybody", () => {
	const join = (token: string, name: string, answers = both("yes", "no")) =>
		call(NOBODY, "join", { token, name, answers });

	it("lets people answer under a name of their own, and gives each a personal link", async () => {
		const id = await started({ link: true });
		const token = await linkOf(id);
		expect(await seeBy(token)).toMatchObject({
			joining: true,
			mayAnswer: true,
		});
		const { token: own } = await join(token, "Gus");
		expect(own).not.toBe(token);
		expect(await seeBy(own!)).toMatchObject({
			joining: false,
			own: both("yes", "no"),
		});
		expect(await answerBy(own!, both("no", "no"))).toEqual({});
		// The shared link answers for nobody.
		expect(await answerBy(token, both("no", "no"))).toEqual({
			problem: "gone",
		});
		expect(await join(own!, "Hal")).toEqual({ problem: "gone" });
		const [gus] = (await see(EDITOR, id))!.people!.filter(
			({ viaLink }) => viaLink,
		);
		expect(gus).toMatchObject({ name: "Gus", answers: both("no", "no") });

		const remove = (actor: ActorRef, person: string) =>
			call(actor, "removePerson", { id, person });
		expect(await remove(ADA, gus!.id)).toEqual({ done: false });
		const invitedOne = (await see(EDITOR, id))!.people!.find(
			({ viaLink }) => !viaLink,
		);
		expect(await remove(EDITOR, invitedOne!.id)).toEqual({ done: false });
		expect(await remove(EDITOR, gus!.id)).toEqual({ done: true });
		expect(await seeBy(own!)).toBeUndefined();
	});

	it("refuses what is incomplete, late or too much", async () => {
		const id = await started({
			link: true,
			deadline: "2027-03-28T18:00",
		});
		const token = await linkOf(id);
		expect(await join("wrong", "Gus")).toEqual({ problem: "gone" });
		expect(await join(token, "")).toEqual({ problem: "name" });
		expect(await join(token, "Gus", { o1: "yes" } as never)).toEqual({
			problem: "incomplete",
		});
		await host
			.db(ID)
			.insert(participant)
			.values(
				Array.from({ length: PEOPLE_MAX - 3 }, (_, at) => ({
					id: `x-${at}`,
					pollId: id,
				})),
			);
		expect(await join(token, "Gus")).toEqual({ problem: "full" });
		now = Temporal.Instant.from("2027-03-28T16:00:00Z");
		expect(await join(token, "Gus")).toEqual({ problem: "over" });
		for (let at = 0; at < 100; at += 1) await join(token, "Gus");
		expect(await join(token, "Gus")).toEqual({ problem: "too-many" });
	});

	it("can be made, replaced and switched off by the organiser", async () => {
		const id = await started();
		const link = (on: boolean, actor = EDITOR) =>
			call(actor, "link", { id, on });
		expect(await link(true, ADA)).toEqual({ done: false });
		expect(await link(true)).toEqual({ done: true });
		const first = await linkOf(id);
		expect(await link(true)).toEqual({ done: true });
		expect(await seeBy(first)).toBeUndefined();
		const second = await linkOf(id);
		expect(await join(second, "Gus")).toHaveProperty("token");
		expect(await link(false)).toEqual({ done: true });
		expect(await seeBy(second)).toBeUndefined();
		expect(await see(EDITOR, id)).not.toHaveProperty("link");
		await call(EDITOR, "end", { id });
		expect(await link(true)).toEqual({ done: false });
	});

	it("stops working while somebody still has the form open", async () => {
		const id = await started({ link: true });
		const token = await linkOf(id);
		// The link is replaced after the token was looked up and before the poll is locked.
		const consume = vi.spyOn(Temporal.Now, "instant");
		consume.mockImplementation(() => now);
		const blocker = host.db(ID).transaction(async (tx) => {
			await tx.update(poll).set({ tokenHash: "other" }).where(eq(poll.id, id));
			const joining = join(token, "Gus");
			await new Promise((done) => setTimeout(done, 200));
			return { joining };
		});
		expect(await (await blocker).joining).toEqual({ problem: "gone" });
	});
});

describe("an anonymous question", () => {
	const engine = () =>
		host.as(SYSTEM, () =>
			host.access(ID).get("tingbok:ballots" as never),
		) as unknown as PluginExports["tingbok:ballots"];
	const cast = async (
		id: string,
		actor: ActorRef,
		who: Record<string, string>,
		option: string,
	) => {
		const ballotId = (await rows()).find((row) => row.id === id)!.ballotId!;
		const { publicKey } = (await host.as(SYSTEM, () =>
			engine().get(ballotId),
		))!;
		const blank = await blankPapers(publicKey!, 1);
		const issued = (await call(actor, "papers", {
			...who,
			blinded: blindedOf(blank),
		})) as { signatures: string[] };
		const [paper] = (await signPapers(
			publicKey!,
			blank,
			issued.signatures,
		)) as [Extract<Paper, { state: "ready" }>];
		await host.as(SYSTEM, () =>
			engine().cast({
				ballotId,
				token: paper.token,
				signature: paper.signature,
				option,
			}),
		);
	};

	it("keeps from everybody, the organiser too, who chose what", async () => {
		const id = await question({
			anonymous: true,
			multiple: true,
			link: true,
			deadline: "2027-03-28T18:00",
			addresses: [{ address: "emil@x.example" }],
		});
		const emil = tokenIn("emil@x.example");
		expect(await see(EDITOR, id)).toMatchObject({
			anonymous: true,
			multiple: false,
			open: false,
			turnout: { answered: 0, asked: 4 },
		});
		expect(await see(EDITOR, id)).not.toHaveProperty("link");
		expect((await see(ADA, id))!.ballot).toMatchObject({
			mode: "secret",
			status: "open",
			options: [
				{ id: "o1", label: "Tea" },
				{ id: "o2", label: "Coffee" },
			],
		});
		expect((await call(ADA, "list")).polls[0]!.waiting).toBe(true);
		await cast(id, ADA, { id }, "o1");
		await cast(id, NOBODY, { token: emil }, "o1");
		expect((await call(ADA, "list")).polls[0]!.waiting).toBe(false);
		// The votes never go through the plugin.
		expect(await answer(ADA, id, { o1: "yes" })).toEqual({ problem: "gone" });
		expect(await call(EDITOR, "link", { id, on: true })).toEqual({
			done: false,
		});
		mails = [];
		await host.runJob(ID, "remind", { id });
		expect(subjects()).toEqual([
			"cleo@x.example: Your answer is missing: Drinks",
		]);
		const running = (await see(EDITOR, id))!;
		expect(running.turnout).toEqual({ answered: 2, asked: 4 });
		expect(running).not.toHaveProperty("counts");
		for (const one of running.people!)
			expect(one).not.toHaveProperty("answers");
		expect(await see(ADA, id)).not.toHaveProperty("turnout");

		now = Temporal.Instant.from("2027-03-28T16:00:00Z");
		expect(await call(BEN, "papers", { id, blinded: ["x"] })).toEqual({
			outcome: "closed",
		});
		expect(await call(STRANGER, "papers", { id, blinded: ["x"] })).toEqual({
			outcome: "not-a-voter",
		});
		// Whoever looks after the deadline sees the numbers at once.
		const over = (await seeBy(emil))!;
		expect(over.counts).toEqual({
			o1: { yes: 2, maybe: 0 },
			o2: { yes: 0, maybe: 0 },
		});
		expect(over).not.toHaveProperty("people");
		expect(await see(EDITOR, id)).not.toHaveProperty("turnout");
	});

	it("opens when somebody looks before the event arrived, and only once", async () => {
		const { id } = await call(EDITOR, "create", {
			...QUESTION,
			anonymous: true,
		});
		expect((await call(ADA, "list")).polls[0]!.waiting).toBe(false);
		expect(await call(ADA, "papers", { id, blinded: ["x"] })).toEqual({
			outcome: "closed",
		});
		expect((await see(ADA, id!))!.ballot).toBeDefined();
		const [{ ballotId }] = (await rows()) as [typeof poll.$inferSelect];
		// An attempt that was interrupted before it was noted here.
		await host.db(ID).update(poll).set({ ballotId: null });
		await settle();
		expect((await rows())[0]!.ballotId).toBe(ballotId);
		expect(await host.as(SYSTEM, () => engine().find(id!))).toHaveLength(1);
	});

	it("takes its votes along when it is deleted, or its organiser's account is", async () => {
		const { mine, others } = {
			mine: await question({ anonymous: true }),
			others: await started({ ...QUESTION, anonymous: true }, user("leaver")),
		};
		const ballotOf = async (id: string) =>
			(await rows()).find((row) => row.id === id)!.ballotId!;
		const [first, second] = [await ballotOf(mine), await ballotOf(others)];
		const stateOf = async (ballotId: string) =>
			(await host.as(SYSTEM, () => engine().get(ballotId)))!.state;
		expect(await call(ADA, "remove", { id: mine })).toEqual({ done: false });
		expect(await call(EDITOR, "remove", { id: mine })).toEqual({ done: true });
		expect(await stateOf(first)).toBe("cancelled");
		await host
			.db(ID)
			.transaction((tx) =>
				host.hooks.run(
					"user.deleted" as never,
					{ userId: "leaver" } as never,
					{ tx } as never,
				),
			);
		await settle();
		expect(await stateOf(second)).toBe("cancelled");
		expect(await rows()).toEqual([]);
	});
});

describe("choosing a date", () => {
	const decide = (id: string, more: object, actor = EDITOR) =>
		call(actor, "decide", { id, option: "o1", as: "note", ...more });

	it("plans a meeting, and writes to whom the meeting did not invite", async () => {
		const id = await started({
			addresses: [{ address: "emil@x.example" }],
			link: true,
		});
		await call(NOBODY, "join", {
			token: await linkOf(id),
			name: "Gus",
			answers: both("yes", "yes"),
		});
		expect(await call(EDITOR, "targets")).toEqual({
			types: [{ value: "board", label: "Board" }],
			calendar: true,
			mail: true,
		});
		expect(await decide(id, { as: "meeting", typeId: "club" })).toEqual({
			problem: "type",
		});
		mails = [];
		expect(await decide(id, { as: "meeting", typeId: "board" })).toEqual({});
		await settle();
		const [{ outcome }] = (await rows()) as [typeof poll.$inferSelect];
		const protocolId = outcome!.protocolId!;
		expect(mails).toEqual([]);
		const [job] = jobs("tell", id);
		expect(job!.payload).toEqual({ id, protocolId });
		invited = { [protocolId]: [ada, ben] };
		await host.runJob(ID, "tell", job!.payload);
		await host.runJob(ID, "tell", job!.payload);
		await host.runJob(ID, "tell", { id: "gone", protocolId });
		expect(subjects()).toEqual([
			"cleo@x.example: The date is fixed: Summer party",
			"emil@x.example: The date is fixed: Summer party",
		]);
		expect(mails[0]!.text).toMatch(
			/Monday, April 5, 2027.*8:00.*Europe\/Berlin/s,
		);
		expect(new TextDecoder().decode(mails[0]!.attachments![0]!.content)).toBe(
			"Summer party 2027-04-05T18:00:00 2027-04-05T20:00:00 Europe/Berlin",
		);
		expect(await see(ADA, id)).toMatchObject({
			state: "decided",
			chosen: "o1",
			outcome: "meeting",
			mayAnswer: false,
			protocol: expect.stringContaining("2027-04-05"),
		});
		expect(await decide(id, {})).toEqual({ problem: "decided" });
	});

	it("creates a calendar event that invites everybody it can", async () => {
		const id = await started({
			addresses: [
				{ address: "emil@x.example" },
				{ address: "fay@x.example", name: "Fay" },
			],
			link: true,
		});
		await call(NOBODY, "join", {
			token: await linkOf(id),
			name: "Gus",
			answers: both("yes", "yes"),
		});
		expect(await decide(id, { as: "event" })).toEqual({ problem: "calendar" });
		mails = [];
		const target = { as: "event", calendarId: "c1" };
		refuseEvents = true;
		await expect(decide(id, target)).rejects.toThrow("No such calendar");
		// Nothing was decided.
		expect((await see(EDITOR, id))!.state).toBe("open");
		refuseEvents = false;
		expect(await decide(id, target)).toEqual({});
		await settle();
		// The calendar writes the mails, and checks what the organiser may do.
		expect(mails).toEqual([]);
		expect(events).toHaveLength(1);
		const [{ event, actor }] = events as [(typeof events)[number]];
		expect(actor).toMatchObject({ kind: "user", id: "editor" });
		expect(event).toMatchObject({
			calendarId: "c1",
			title: "Summer party",
			description: "Where and when?",
			start: Temporal.PlainDateTime.from("2027-04-05T18:00"),
			end: Temporal.PlainDateTime.from("2027-04-05T20:00"),
		});
		const attendees = event["attendees"] as object[];
		expect(attendees).toHaveLength(5);
		expect(attendees).toEqual(
			expect.arrayContaining([
				{ personId: ada },
				{ address: "emil@x.example" },
				{ address: "fay@x.example", name: "Fay" },
			]),
		);
		const plain = await started({ body: "" });
		await decide(plain, { ...target, option: "o2" });
		expect(events[1]!.event).not.toHaveProperty("description");
		expect(events[1]!.event).not.toHaveProperty("end");
	});

	it("can only tell everybody, also after the poll was ended", async () => {
		const id = await started();
		await call(EDITOR, "end", { id });
		await settle();
		mails = [];
		expect(await decide(id, {}, ADA)).toEqual({ problem: "gone" });
		expect(await decide(id, { option: "o9" })).toEqual({ problem: "option" });
		expect(await decide(id, { option: "o2" })).toEqual({});
		await settle();
		expect(subjects()).toEqual([
			"ada@account.example: The date is fixed: Summer party",
			"ben@account.example: Der Termin steht fest: Summer party",
			"cleo@x.example: The date is fixed: Summer party",
		]);
		const [{ attachments }] = mails as [Mail];
		expect(new TextDecoder().decode(attachments![0]!.content)).toContain(
			"undefined",
		);
		const about = await question();
		expect(await decide(about, {})).toEqual({ problem: "gone" });
	});

	it("does nothing for a poll that was deleted before the event arrived", async () => {
		const early = await call(EDITOR, "create", DATES);
		await call(EDITOR, "remove", { id: early.id });
		await settle();
		const id = await started();
		mails = [];
		await decide(id, {});
		await call(EDITOR, "remove", { id });
		await settle();
		expect(mails).toEqual([]);
	});
});

describe("the people", () => {
	const merge = async (from: string, into: string) => {
		await people((directory) =>
			directory.mergePeople({ fromPersonId: from, intoPersonId: into }),
		);
		await settle();
	};

	it("keep their answer when they are merged, once for each poll", async () => {
		const twins: string[] = [];
		for (const name of ["Ada Two", "Ada Three", "Ada Four"])
			twins.push(await guest(name, { email: `${name.slice(4)}@x.example` }));
		const [two, three, four] = twins as [string, string, string];
		const ids = { people: [`person:${two}`, `person:${ada}`] };
		const alone = await started({ people: [`person:${two}`] });
		const first = await started(ids);
		await answerBy(tokenIn("Two@x.example"), both("yes", "yes"));
		await merge(two, ada);
		expect((await see(ADA, alone))!.mayAnswer).toBe(true);
		const view = (await see(EDITOR, first))!;
		expect(view.people).toHaveLength(1);
		expect(view.people![0]).toMatchObject({
			name: "Ada Adler",
			answers: both("yes", "yes"),
		});
		// The one who answered stays, whoever it is.
		const second = await started({
			people: [`person:${three}`, `person:${ada}`],
		});
		await answer(ADA, second, both("no", "no"));
		await merge(three, ada);
		expect((await see(EDITOR, second))!.people).toEqual([
			expect.objectContaining({ answers: both("no", "no") }),
		]);
		const third = await started({
			people: [`person:${four}`, `person:${ada}`],
		});
		await merge(four, ada);
		expect((await see(EDITOR, third))!.people).toHaveLength(1);
	});

	it("disappear with their answers when they are forgotten", async () => {
		const emil = await guest("Emil Ender", { email: "ee@x.example" });
		const id = await started({ people: [`person:${emil}`, `person:${ada}`] });
		const token = tokenIn("ee@x.example");
		await answerBy(token, both("yes", "yes"));
		await people((directory) => directory.forgetPerson(emil));
		await settle();
		expect(await seeBy(token)).toBeUndefined();
		expect((await see(EDITOR, id))!.people).toHaveLength(1);
		// Somebody the directory does not know at all has no name.
		await host.db(ID).update(participant).set({ personId: "P-99999" });
		expect((await see(EDITOR, id))!.people![0]!.name).toBe(
			"Somebody who is no longer in the directory",
		);
	});
});

const KEY = "tingbok:polls/polls";

describe("the dataset", () => {
	it("holds what is over, by organiser, person and age", async () => {
		await started();
		const id = await started({
			addresses: [{ address: "emil@x.example", name: "Emil" }],
		});
		await answer(ADA, id, both("yes", "maybe"));
		await answer(BEN, id, both("no", "no"));
		await call(EDITOR, "end", { id });
		const list = async (query: object = {}) =>
			(await host.datasets.list(KEY, { limit: 10, ...query })).refs.length;
		expect(await list()).toBe(1);
		expect(await list({ owner: { kind: "user", id: "editor" } })).toBe(1);
		expect(await list({ owner: { kind: "user", id: "ada" } })).toBe(0);
		expect(await list({ owner: { kind: "person", id: ada } })).toBe(1);
		expect(await list({ owner: { kind: "person", id: dora } })).toBe(0);
		expect(await list({ olderThan: now })).toBe(0);
		expect(await list({ olderThan: now.add({ seconds: 1 }) })).toBe(1);

		const [record] = await host.as(EDITOR, () =>
			host.datasets.disclose(KEY, {
				ids: [id],
				subject: { person: [ada] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(record).toMatchObject({
			others: 3,
			data: {
				participants: [{ personId: ada, answers: both("yes", "maybe") }],
			},
		});
		expect(record!.summary).toMatch(/Monday, April 5, 2027.*: Yes/);
		expect(record!.summary).toMatch(/Friday, April 9, 2027.*: Maybe/);
		expect(JSON.stringify(record)).not.toContain("emil");
		expect([...(await host.datasets.titles(KEY, [id])).values()]).toEqual([
			"Summer party",
		]);

		const second = await question();
		await call(EDITOR, "end", { id: second });
		const [about] = await host.as(EDITOR, () =>
			host.datasets.disclose(KEY, {
				ids: [second],
				subject: { person: [ada] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(about!.summary).toContain("Drinks");
		const first = await host.datasets.list(KEY, { limit: 1 });
		const rest = await host.datasets.list(KEY, {
			limit: 1,
			cursor: first.cursor!,
		});
		expect([...first.refs, ...rest.refs].map((ref) => ref.id).sort()).toEqual(
			[id, second].sort(),
		);
		expect(rest.cursor).toBeUndefined();
	});

	it("deletes polls that are over, and no others", async () => {
		const open = await started();
		const over = await started();
		await call(EDITOR, "end", { id: over });
		expect(
			await host.datasets.purge(KEY, { ids: [open, over, "x"] } as never),
		).toEqual([over]);
		expect((await rows()).map(({ id }) => id)).toEqual([open]);
	});
});

it("works without the plugins it can do without", async () => {
	const scratch = await createTestHost({
		plugins: required,
		...options,
	} as never);
	const ask = <N extends keyof typeof declared>(name: N, input: object) =>
		scratch.as(EDITOR, () =>
			scratch.db(ID).transaction(async (tx) =>
				scratch.action(ID, name)!.def.handler(
					input as never,
					{
						db: tx,
						actor: EDITOR,
					} as never,
				),
			),
		) as Promise<Outputs[N]>;
	try {
		expect([...scratch.failures]).toEqual([]);
		const { id } = await ask("create", { ...DATES, people: [], link: true });
		expect(await ask("targets", {})).toMatchObject({
			calendar: false,
			mail: false,
		});
		expect(
			await ask("decide", {
				id,
				option: "o1",
				as: "event",
				calendarId: "c1",
			}),
		).toEqual({ problem: "calendar" });
		await ask("decide", { id, option: "o1", as: "note" });
		await scratch.deliverEvents();
		await scratch.runJob(ID, "tell", { id, protocolId: "p" });
	} finally {
		await scratch.close();
	}
});

it("sends the chosen date without a file when there is no calendar", async () => {
	mails = [];
	const scratch = await createTestHost({
		plugins: [...required, mail],
		...options,
	} as never);
	try {
		const ask = (name: string, input: object) =>
			scratch.as(EDITOR, () =>
				scratch.db(ID).transaction(async (tx) =>
					scratch.action(ID, name)!.def.handler(
						input as never,
						{
							db: tx,
							actor: EDITOR,
						} as never,
					),
				),
			) as Promise<{ id: string }>;
		const { id } = await ask("create", {
			...DATES,
			people: [],
			addresses: [{ address: "emil@x.example" }],
		});
		await ask("decide", { id, option: "o1", as: "note" });
		for (let round = 0; round < 3; round += 1) await scratch.deliverEvents();
		const chosen = mails.find(({ subject }) => subject.includes("date is"));
		expect(chosen).toBeDefined();
		expect(chosen).not.toHaveProperty("attachments");
	} finally {
		await scratch.close();
	}
});

it("runs on its own database schema only", () => {
	expect(host.order).toContain(BALLOTS);
	expect(manifest.protocolAccess).toBeUndefined();
});
