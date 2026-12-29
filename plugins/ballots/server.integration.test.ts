import {
	definePlugin,
	type PluginDb,
	type PluginExports,
	type PluginId,
} from "@tingbok/plugin-sdk";
import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	type DatasetSeed,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
	ALL_INTERNAL_MARKERS,
	SOURCE_FIXTURE,
} from "../../tests/confidentiality/fixtures.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import {
	type BallotView,
	type Overview,
	PAPERS_MAX,
	type Prepared,
} from "./actions.ts";
import { cancelBallot, castPaper, closeBallot, voteNamed } from "./engine.ts";
import manifest from "./manifest.ts";
import type { Mode, Option } from "./model.ts";
import { CAST_PATH } from "./paper-format.ts";
import { blankPapers, blindedOf, type Paper, signPapers } from "./papers.ts";
import { ballot, namedVote, spentToken, voter } from "./schema.ts";
import server from "./server.ts";
import type { BallotsExports } from "./types.ts";

const ID = "tingbok:ballots" as PluginId;
const P1 = "0198c000-0000-7000-8000-000000000001";
const P2 = "0198c000-0000-7000-8000-000000000002";
const NOWHERE = "0198c000-0000-7000-8000-0000000000ff";

const { env } = await useTestDatabase();
useLocale("en");

// -- What the plugin uses of its dependencies -----------------------------------------------------------

type MotionInText = Awaited<
	ReturnType<PluginExports["builtin:motions"]["motionsIn"]>
>[number];
interface FakePerson {
	name: string;
	handle?: string;
	userId?: string;
}
const EVERYONE: Record<string, FakePerson> = {
	"P-1": { name: "Ada Adler", handle: "ada", userId: "ada" },
	"P-2": { name: "Ben Brandt", userId: "ben" },
	"P-3": { name: "Cleo Curie", handle: "cleo" },
	"P-4": { name: "Eda Editor", handle: "eda", userId: "editor" },
};
interface FakeVoter {
	id: string;
	weight?: number;
	represents?: string[];
}
let registry: Record<string, FakePerson> = {};
let present: FakeVoter[] = [];
/** Who may not vote on a motion, by its number. */
let excluded: Record<string, string> = {};
/** The times the attendance was asked for. */
let askedTimes: (string | undefined)[] = [];
let motionsInText: MotionInText[] = [];
/** The votes written into the protocol. */
let recorded: Record<string, unknown>[] = [];
let recordFails = false;

const fake = (id: string, version: string, exports: object): TestPlugin => ({
	manifest: definePlugin({
		id: id as PluginId,
		version,
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
	}),
	server: { actions: {}, setup: () => exports } as never,
});

const people = fake("builtin:people", "0.6.0", {
	getPerson: async ({ personId }: { personId: string }) => {
		const found = registry[personId];
		return found && { personId, displayName: found.name, handle: found.handle };
	},
	userIdOf: async (personId: string) => registry[personId]?.userId,
	personOfUser: async (userId: string) => {
		const found = Object.entries(registry).find(
			([, person]) => person.userId === userId,
		);
		return found && { personId: found[0] };
	},
});
const attendance = fake("builtin:attendance", "0.8.0", {
	electorateNow: async (
		_protocolId: string,
		votes: { time?: string; motionId?: string }[],
	) =>
		votes.map(({ time, motionId }) => {
			askedTimes.push(time);
			return {
				voters: present
					.filter(({ id }) => excluded[motionId ?? ""] !== id)
					.map(({ id, weight = 1, represents = [] }) => ({
						person: { personId: id },
						member: true,
						heads: 1 + represents.length,
						weight,
						represented: represents.map((personId) => ({ personId })),
					})),
			};
		}),
});
const motions = fake("builtin:motions", "0.8.0", {
	motionsIn: async () => motionsInText,
	recordVote: async (vote: Record<string, unknown>) => {
		if (recordFails) throw new Error("The protocol is being published");
		const found = motionsInText.some(
			(entry) => entry.motionId === vote["motionId"],
		);
		if (found) recorded.push(vote);
		return { found };
	},
});

const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};
const plugins = [people, attendance, motions, plugin];

for (const check of conformanceChecks({
	plugins,
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

// -- The host -------------------------------------------------------------------------------------------

let host: TestHost | undefined;
afterEach(async () => {
	await host?.close();
	host = undefined;
});

const ADA = { kind: "user", id: "ada" } as const;
const BEN = { kind: "user", id: "ben" } as const;
const EDITOR = { kind: "user", id: "editor" } as const;
/** Reads the public version only, and votes nowhere. */
const READER = { kind: "user", id: "reader" } as const;
const VISITOR = { kind: "anonymous" } as const;
type Actor = { kind: string; id?: string };

const today = () => Temporal.Now.plainDateISO("UTC").toString();
const protocol = (over: Partial<TestProtocol> = {}): TestProtocol => ({
	id: P1,
	slug: "board-1",
	typeId: "board",
	status: "draft",
	date: today(),
	publicText: "",
	internalText: SOURCE_FIXTURE,
	...over,
});
const motion = (motionId: string, over: Partial<MotionInText> = {}) => ({
	motionId,
	body: `The text of ${motionId}.`,
	voted: false,
	weighted: false,
	...over,
});

async function start(protocols = [protocol()]): Promise<TestHost> {
	registry = structuredClone(EVERYONE);
	present = [{ id: "P-1" }, { id: "P-2" }, { id: "P-3" }];
	excluded = {};
	askedTimes = [];
	motionsInText = [motion("M-1"), motion("M-2")];
	recorded = [];
	recordFails = false;
	host = await createTestHost({
		plugins,
		database: databaseFromEnv(env),
		types: [{ id: "board", name: "Board" }],
		protocols,
		protocolAccess: { internal: ["ada"], edit: ["editor"] },
	});
	expect([...host.failures]).toEqual([]);
	await db().delete(ballot);
	return host;
}

const db = () => host!.db(ID);

/** Runs an action as the app does: in a transaction of its own. */
const run = <T>(name: string, input: object, actor: Actor) =>
	db().transaction(
		(tx) =>
			host!
				.action(ID, name)!
				.def.handler(input as never, { db: tx, actor } as never) as Promise<T>,
	);

const overview = (actor: Actor, id = P1) =>
	run<Overview>("overview", { protocol: id }, actor);
const open = (mode: Mode, motionId = "M-1", id = P1) =>
	run<{ problem?: string }>(
		"open",
		{ protocol: id, motion: motionId, mode },
		EDITOR,
	);

/** Opens a ballot and gives what the editor sees of it. */
async function opened(mode: Mode, motionId = "M-1"): Promise<BallotView> {
	expect(await open(mode, motionId)).toEqual({});
	return (await overview(EDITOR)).ballots.find(
		(entry) => entry.motionId === motionId && entry.state === "open",
	)!;
}
const inBallot = (id: string) => ({ protocol: P1, ballot: id });
const vote = (id: string, option: Option, actor: Actor) =>
	run<{ outcome: string }>("vote", { ...inBallot(id), option }, actor);
const enter = (id: string, person: string, option: Option | null) =>
	run<{ outcome: string }>(
		"enter",
		{ ...inBallot(id), person, option },
		EDITOR,
	);
const close = (id: string, input: object = {}) =>
	run<{ outcome: string }>("close", { ...inBallot(id), ...input }, EDITOR);
const viewOf = async (id: string, actor: Actor) =>
	(await overview(actor)).ballots.find((entry) => entry.id === id);

type Ready = Extract<Paper, { state: "ready" }>;
type Issued = { outcome: string; signatures?: string[] };
const issue = (id: string, blinded: string[], actor: Actor) =>
	run<Issued>("papers", { ...inBallot(id), blinded }, actor);

/** Collects the papers of a voter, as their browser does. */
async function collect(id: string, actor: Actor): Promise<Ready[]> {
	const { mine } = (await viewOf(id, actor))!;
	const blank = await blankPapers(mine!.publicKey!, mine!.heads);
	const answer = await issue(id, blindedOf(blank), actor);
	expect(answer.outcome).toBe("issued");
	return (await signPapers(
		mine!.publicKey!,
		blank,
		answer.signatures!,
	)) as Ready[];
}

/** Sends the vote on a paper to the public route, which gets no session. */
function cast(id: string, { token, signature }: Ready, option: string) {
	const [{ path, route }] = host!.surfaces(ID).routes as unknown as [
		{
			path: string;
			route: {
				auth: string;
				handler: (input: unknown, ctx: unknown) => Promise<unknown>;
			};
		},
	];
	expect(route.auth).toBe("public");
	expect(CAST_PATH.endsWith(`/tingbok/ballots${path}`)).toBe(true);
	return db().transaction((tx) =>
		route.handler({ ballot: id, token, signature, option }, { db: tx }),
	);
}

// -- Telling open pages -----------------------------------------------------------------------------------

describe("telling open pages", () => {
	/** What was told since the last call, in short: `protocol`, or the person of a voter. */
	let seen = 0;
	const told = () => {
		const news = host!.liveChanges.slice(seen);
		seen = host!.liveChanges.length;
		return news
			.map(({ params }) => params["personId"] ?? "protocol")
			.toSorted();
	};
	const ready = async () => {
		await start();
		seen = 0;
	};
	const everybody = ["P-1", "P-2", "P-3", "protocol"];

	it("tells of every step of a vote by name, and the voters only of its start and its end", async () => {
		await ready();
		const { id } = await opened("named");
		expect(told()).toEqual(everybody);
		await vote(id, "for", ADA);
		expect(told()).toEqual(["protocol"]);
		await vote(id, "against", ADA);
		expect(told()).toEqual([]);
		await enter(id, "P-3", "for");
		expect(told()).toEqual(["protocol"]);
		await enter(id, "P-4", "for");
		expect(told()).toEqual([]);
		await close(id);
		expect(told()).toEqual(everybody);
		await close(id);
		expect(told()).toEqual([]);
		await run("write", inBallot(id), EDITOR);
		expect(told()).toEqual(["protocol"]);
	});

	it("says nothing when somebody collects papers or uses one", async () => {
		await ready();
		const { id } = await opened("secret");
		told();
		const [paper] = await collect(id, ADA);
		await cast(id, paper!, "for");
		expect(told()).toEqual([]);
		await run("cancel", inBallot(id), EDITOR);
		expect(told()).toEqual(everybody);
	});

	it("lets those listen to a protocol who read all of it, and everyone to their own votes", async () => {
		await start();
		const topics = host!.surfaces(ID).live;
		expect(topics.map(({ topic, public: open }) => [topic, open])).toEqual([
			["tingbok:ballots/protocol", false],
			["tingbok:ballots/voter", false],
		]);
		const [all, own] = topics;
		const readers = [ADA, EDITOR, READER, VISITOR];
		expect(
			await Promise.all(
				readers.map((reader) => all!.allow({ protocolId: P1 }, reader)),
			),
		).toEqual([true, true, false, false]);
		expect(await own!.allow({ personId: "P-1" }, ADA)).toBe(true);
		expect(await own!.allow({ personId: "P-1" }, BEN)).toBe(false);
		expect(await own!.allow({ personId: "P-1" }, READER)).toBe(false);
	});
});

// -- Opening --------------------------------------------------------------------------------------------

describe("opening a vote", () => {
	it("fixes who may vote at that time, with proxies and weights", async () => {
		await start();
		present = [{ id: "P-1", weight: 5, represents: ["P-9"] }, { id: "P-2" }];
		const view = await opened("named");
		expect(askedTimes).toEqual([expect.stringMatching(/^\d\d:\d\d$/)]);
		expect(view).toMatchObject({
			motionId: "M-1",
			question: "The text of M-1.",
			mode: "named",
			state: "open",
			voteTime: askedTimes[0],
			heads: 3,
			voted: 0,
		});
		expect(view.voters).toEqual([
			{
				personId: "P-1",
				name: "Ada Adler",
				heads: 2,
				weight: 5,
				hasAccount: true,
				status: "missing",
			},
			{
				personId: "P-2",
				name: "Ben Brandt",
				heads: 1,
				weight: 1,
				hasAccount: true,
				status: "missing",
			},
		]);
		// Whoever arrives later does not vote, and whoever leaves still may.
		present = [{ id: "P-3" }];
		expect(await enter(view.id, "P-3", "for")).toEqual({
			outcome: "not-a-voter",
		});
		expect(await vote(view.id, "for", BEN)).toEqual({ outcome: "counted" });
	});

	it("asks for the whole meeting on another day", async () => {
		await start([protocol({ date: "2026-01-15" })]);
		const view = await opened("counts");
		expect(askedTimes).toEqual([undefined]);
		expect(view).not.toHaveProperty("voteTime");
		await close(view.id);
		await host!.deliverEvents();
		expect(recorded).toHaveLength(1);
		expect(recorded[0]).not.toHaveProperty("time");
	});

	it("offers the motions and the voters of right now", async () => {
		await start();
		motionsInText = [
			motion("M-1", { status: "accepted", voted: true }),
			motion("M-2", { weighted: true }),
		];
		present = [{ id: "P-3" }];
		const prepare = () => run("prepare", { protocol: P1 }, EDITOR);
		expect(await prepare()).toEqual({
			locked: false,
			motions: [
				{
					motionId: "M-1",
					body: "The text of M-1.",
					decided: true,
					voted: true,
					weighted: false,
				},
				{
					motionId: "M-2",
					body: "The text of M-2.",
					decided: false,
					voted: false,
					weighted: true,
				},
			],
			voters: [
				{
					personId: "P-3",
					name: "Cleo Curie",
					heads: 1,
					weight: 1,
					hasAccount: false,
				},
			],
		});
	});

	it("leaves out whoever may not vote on one motion", async () => {
		await start();
		excluded = { "M-2": "P-1" };
		const { motions, voters } = (await run(
			"prepare",
			{ protocol: P1 },
			EDITOR,
		)) as Prepared;
		const idsOf = (entries?: { personId: string }[]) =>
			entries?.map(({ personId }) => personId);
		expect(idsOf(voters)).toEqual(["P-1", "P-2", "P-3"]);
		expect(motions.map((entry) => idsOf(entry.voters))).toEqual([
			undefined,
			["P-2", "P-3"],
		]);
		expect(await open("named", "M-2")).toEqual({});
		const [view] = (await overview(EDITOR)).ballots;
		expect(idsOf(view!.voters)).toEqual(["P-2", "P-3"]);
	});

	it("is refused where a vote cannot be held", async () => {
		await start([protocol(), protocol({ id: P2, status: "published" })]);
		const refused = async (problem: string, mode: Mode, id = "M-1", at = P1) =>
			expect(await open(mode, id, at)).toEqual({ problem });

		await refused("locked", "counts", "M-1", P2);
		await refused("gone", "counts", "M-9");
		motionsInText = [
			motion("M-1"),
			motion("M-2", { status: "declined" }),
			motion("M-3", { weighted: true }),
		];
		await refused("decided", "counts", "M-2");
		await refused("weighted", "secret", "M-3");
		present = [{ id: "P-1", represents: Array(PAPERS_MAX).fill("P-9") }];
		await refused("too-many-proxies", "secret");
		present = [];
		await refused("no-voters", "secret");
		registry["P-5"] = { name: "ADA" };
		present = [{ id: "P-1" }, { id: "P-5" }];
		await refused("same-name", "roll-call");
		for (let at = 0; at < 201; at += 1) {
			registry[`P-1${at}`] = { name: `Member ${at}` };
		}
		present = Array.from({ length: 201 }, (_, at) => ({ id: `P-1${at}` }));
		await refused("too-many-voters", "named");
		expect((await overview(EDITOR)).ballots).toEqual([]);
	});

	it("allows one open vote on a motion, also when two people open it at once", async () => {
		await start();
		const both = await Promise.all([open("named"), open("secret")]);
		expect(both).toContainEqual({});
		expect(both).toContainEqual({ problem: "already-open" });
		expect(await open("counts", "M-2")).toEqual({});
		expect((await overview(EDITOR)).ballots).toHaveLength(2);
	});
});

// -- Voting ---------------------------------------------------------------------------------------------

describe("a vote by name on devices", () => {
	it("counts each voter once, and the first vote stays", async () => {
		await start();
		const { id } = await opened("named");
		const outcomes = await Promise.all(
			(["for", "against", "abstain"] as const).map((option) =>
				vote(id, option, ADA),
			),
		);
		expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual([
			"already",
			"already",
			"counted",
		]);
		expect(await vote(id, "for", READER)).toEqual({ outcome: "not-a-voter" });
		expect(await vote(id, "for", VISITOR)).toEqual({ outcome: "not-a-voter" });
		// An account with a person who is not among the voters.
		expect(await vote(id, "for", EDITOR)).toEqual({ outcome: "not-a-voter" });
		expect(await vote(NOWHERE, "for", ADA)).toEqual({ outcome: "closed" });
	});

	it("shows only the turnout while it is open", async () => {
		await start();
		const { id } = await opened("named");
		await vote(id, "against", ADA);
		await enter(id, "P-3", "for");
		const forAda = (await viewOf(id, ADA))!;
		expect(forAda).toMatchObject({
			voted: 2,
			heads: 3,
			mine: { personId: "P-1", heads: 1, status: "done" },
		});
		expect(forAda).not.toHaveProperty("voters");
		expect(forAda).not.toHaveProperty("result");
		expect((await viewOf(id, BEN))!.mine!.status).toBe("open");
		const forEditor = (await viewOf(id, EDITOR))!;
		expect(forEditor).not.toHaveProperty("result");
		expect(forEditor).not.toHaveProperty("mine");
		expect(
			forEditor.voters!.map(({ name, status, option }) => [
				name,
				status,
				option,
			]),
		).toEqual([
			["Ada Adler", "voted", undefined],
			["Ben Brandt", "missing", undefined],
			["Cleo Curie", "entered", "for"],
		]);
	});

	it("lets the minute taker correct only what they entered", async () => {
		await start();
		const { id } = await opened("named");
		await vote(id, "for", ADA);
		expect(await enter(id, "P-1", "against")).toEqual({ outcome: "already" });
		await enter(id, "P-1", null);
		expect(await enter(id, "P-3", "for")).toEqual({ outcome: "counted" });
		expect(await enter(id, "P-3", "abstain")).toEqual({ outcome: "counted" });
		expect(await enter(id, "P-2", "for")).toEqual({ outcome: "counted" });
		expect(await enter(id, "P-2", null)).toEqual({ outcome: "counted" });
		expect(await vote(id, "against", BEN)).toEqual({ outcome: "counted" });
		expect(await enter(NOWHERE, "P-3", "for")).toEqual({ outcome: "closed" });
		await close(id);
		expect(await viewOf(id, EDITOR)).toMatchObject({
			result: { counts: { for: 1, against: 1, abstain: 1 } },
		});
		expect(await enter(id, "P-3", "for")).toEqual({ outcome: "closed" });
		expect(await vote(id, "for", ADA)).toEqual({ outcome: "closed" });
	});

	it("keeps people without a person out of the list, and offers no buttons in a roll call", async () => {
		await start();
		const { id } = await opened("roll-call");
		delete registry["P-3"];
		expect((await viewOf(id, EDITOR))!.voters).toHaveLength(2);
		expect(await viewOf(id, ADA)).not.toHaveProperty("mine");
		expect(await vote(id, "for", ADA)).toEqual({ outcome: "closed" });
	});
});

describe("a secret vote on devices", () => {
	it("counts each paper once, with one paper for each person a voter stands for", async () => {
		await start();
		present = [{ id: "P-1", represents: ["P-9"] }, { id: "P-2" }];
		const { id } = await opened("secret");
		const [own, proxy] = (await collect(id, ADA)) as [Ready, Ready];
		expect(await cast(id, own, "for")).toEqual({ outcome: "counted" });
		const twice = await Promise.all([
			cast(id, proxy, "against"),
			cast(id, proxy, "against"),
		]);
		expect(twice).toContainEqual({ outcome: "counted" });
		expect(twice).toContainEqual({ outcome: "already" });
		expect(await cast(id, own, "against")).toEqual({ outcome: "already" });
		expect(await viewOf(id, ADA)).toMatchObject({
			voted: 2,
			heads: 3,
			mine: { status: "done" },
		});
		expect((await viewOf(id, EDITOR))!.voters).toMatchObject([
			{ personId: "P-1", status: "papers" },
			{ personId: "P-2", status: "missing" },
		]);
	});

	it("hands out papers once, and the same ones again when the answer got lost", async () => {
		await start();
		const { id } = await opened("secret");
		const { publicKey } = (await viewOf(id, ADA))!.mine!;
		const [first, second] = await Promise.all([
			blankPapers(publicKey!, 1),
			blankPapers(publicKey!, 1),
		]);
		const answer = await issue(id, blindedOf(first), ADA);
		expect(answer.outcome).toBe("issued");
		expect(await issue(id, blindedOf(first), ADA)).toEqual(answer);
		expect(await issue(id, blindedOf(second), ADA)).toEqual({
			outcome: "already",
		});
		// Two devices at the same moment: one of them gets the papers.
		const both = await Promise.all([
			issue(id, blindedOf(first), BEN),
			issue(id, blindedOf(second), BEN),
		]);
		expect(both.map(({ outcome }) => outcome).sort()).toEqual([
			"already",
			"issued",
		]);
	});

	it("hands out none to others, and none for unusable values", async () => {
		await start();
		const { id } = await opened("secret");
		const blinded = blindedOf(
			await blankPapers((await viewOf(id, ADA))!.mine!.publicKey!, 2),
		);
		const one = blinded.slice(0, 1);
		const refused = async (outcome: string, value: string[], actor: Actor) =>
			expect(await issue(id, value, actor)).toEqual({ outcome });
		await refused("not-a-voter", one, READER);
		await refused("not-a-voter", one, EDITOR);
		await refused("invalid", blinded, ADA);
		await refused(
			"invalid",
			[Buffer.alloc(256, 255).toString("base64url")],
			ADA,
		);
		expect(await issue(NOWHERE, one, ADA)).toEqual({ outcome: "closed" });
		expect((await viewOf(id, ADA))!.mine!.status).toBe("open");
		const named = await opened("named", "M-2");
		expect(await issue(named.id, one, ADA)).toEqual({ outcome: "closed" });
	});

	it("takes no paper of another ballot, and none after the end", async () => {
		await start();
		const first = await opened("secret");
		const second = await opened("secret", "M-2");
		const [paper] = (await collect(first.id, ADA)) as [Ready];
		expect(await cast(second.id, paper, "for")).toEqual({ outcome: "invalid" });
		expect(await cast(NOWHERE, paper, "for")).toEqual({ outcome: "closed" });
		await close(first.id);
		expect(await cast(first.id, paper, "for")).toEqual({ outcome: "closed" });
	});

	it("counts nothing that arrives while the ballot is being closed", async () => {
		await start();
		const { id } = await opened("secret");
		const [paper] = (await collect(id, ADA)) as [Ready];
		let late: Promise<unknown> | undefined;
		await db().transaction(async (tx) => {
			await closeBallot(tx, { ballotId: id, now: Temporal.Now.instant() });
			late = cast(id, paper, "for");
			// Long enough for the vote to find the paper good and to wait for the ballot.
			await new Promise((resolve) => setTimeout(resolve, 300));
		});
		expect(await late).toEqual({ outcome: "closed" });
		expect((await viewOf(id, EDITOR))!.result!.counts.for).toBe(0);
	});

	it("adds votes on paper, but no more than there are voters without papers of their own", async () => {
		await start();
		const { id } = await opened("secret");
		const [paper] = (await collect(id, ADA)) as [Ready];
		await cast(id, paper, "against");
		const onPaper = (count: number) =>
			close(id, { counts: { for: count, against: 0, abstain: 0 } });
		expect(await onPaper(3)).toEqual({ outcome: "too-many" });
		expect((await viewOf(id, EDITOR))!.state).toBe("open");
		expect(await onPaper(2)).toEqual({ outcome: "closed" });
		expect((await viewOf(id, EDITOR))!.result).toEqual({
			counts: { for: 2, against: 1, abstain: 0 },
		});
	});

	it("stores nothing that joins a person to a vote", async () => {
		await start();
		const { id } = await opened("secret");
		const [ada] = (await collect(id, ADA)) as [Ready];
		const [ben] = (await collect(id, BEN)) as [Ready];
		await cast(id, ben, "against");
		await cast(id, ada, "for");
		const voters = await db().select().from(voter).orderBy(voter.personId);
		const tokens = await db().select().from(spentToken);
		// The papers that were used, in no way like what the voters were given.
		expect(tokens.map(({ token }) => token).sort()).toEqual(
			[ada.token, ben.token].sort(),
		);
		const aboutPeople = JSON.stringify(voters);
		for (const { token, signature } of [ada, ben]) {
			expect(aboutPeople).not.toContain(token);
			expect(aboutPeople).not.toContain(signature);
		}
		// The random tokens may look like anything, so what is checked is that a row holds nothing else.
		expect(
			tokens.map(({ token, ...others }) => [typeof token, others]),
		).toEqual([ada, ben].map(() => ["string", { ballotId: id }]));
		// The rows of the votes and those of the people were written by different transactions.
		// raw-sql: reads the system column that names the transaction which wrote a row.
		const written = await host!.admin`
			SELECT 'voter' AS kind, xmin::text FROM plugin_tingbok_ballots.voter WHERE issued IS NOT NULL
			UNION ALL SELECT 'token', xmin::text FROM plugin_tingbok_ballots.spent_token`;
		expect(new Set(written.map((row) => row["xmin"])).size).toBe(4);
		// Neither the log, nor the audit trail, nor an event tells of a paper or a vote.
		expect(JSON.stringify([host!.logs, host!.events])).not.toMatch(
			new RegExp([ada.token, ben.token].join("|")),
		);

		await close(id);
		expect(await db().select().from(voter)).toEqual([]);
		expect(await db().select().from(spentToken)).toEqual([]);
		const [row] = await db().select().from(ballot);
		expect(row).toMatchObject({ publicKey: null, sealedKey: null, heads: 3 });
	});
});

// -- Closing --------------------------------------------------------------------------------------------

describe("the end of a vote", () => {
	it("writes the names of a named vote into the motion, with the time of its start", async () => {
		await start();
		present = [
			{ id: "P-1", weight: 10, represents: ["P-9"] },
			{ id: "P-2", weight: 2 },
			{ id: "P-3" },
		];
		const { id, voteTime } = await opened("named");
		await vote(id, "for", ADA);
		await vote(id, "against", BEN);
		expect(await close(id)).toEqual({ outcome: "closed" });
		expect(await viewOf(id, EDITOR)).toMatchObject({
			state: "closed",
			voted: 3,
			result: { counts: { for: 2, against: 1, abstain: 0 } },
			written: "pending",
		});
		delete registry["P-2"];
		await host!.deliverEvents();
		expect(recorded).toEqual([
			{
				protocolId: P1,
				motionId: "M-1",
				votes: { for: ["ada"], against: ["P-2"], abstain: [] },
				time: voteTime,
			},
		]);
		expect((await viewOf(id, EDITOR))!.written).toBe("written");
		// Who did not vote is not kept.
		expect(await db().select().from(voter)).toHaveLength(2);
	});

	it("writes the counts of a vote in the room, by weight where the category asks for it", async () => {
		await start();
		motionsInText = [motion("M-1", { weighted: true }), motion("M-2")];
		const counts = { for: 2, against: 1, abstain: 0 };
		const weighted = await opened("counts");
		expect(weighted.weighted).toBe(true);
		await close(weighted.id, { counts, weightedVotes: "120/30/0" });
		const plain = await opened("counts", "M-2");
		await close(plain.id);
		await host!.deliverEvents();
		expect(recorded).toEqual([
			expect.objectContaining({
				motionId: "M-1",
				votes: "2/1/0",
				weightedVotes: "120/30/0",
			}),
			expect.objectContaining({ motionId: "M-2", votes: "0/0/0" }),
		]);
		expect(recorded[1]).not.toHaveProperty("weightedVotes");
		expect((await viewOf(weighted.id, EDITOR))!.result).toEqual({
			counts,
			weightedVotes: "120/30/0",
		});
	});

	it("happens once, also when two people close at the same time", async () => {
		await start();
		const { id } = await opened("named");
		const both = await Promise.all([close(id), close(id)]);
		expect(both).toContainEqual({ outcome: "closed" });
		expect(both).toContainEqual({ outcome: "gone" });
		expect(await close(NOWHERE)).toEqual({ outcome: "gone" });
		// Delivered again, the event changes nothing.
		await host!.deliverEvents();
		expect(recorded).toHaveLength(1);
		expect(await run("write", inBallot(id), EDITOR)).toEqual({ written: true });
		expect(recorded).toHaveLength(1);
	});

	it("loses no vote that arrives at the same moment", async () => {
		await start();
		const { id } = await opened("named");
		const [mine, , ended] = await Promise.all([
			vote(id, "for", ADA),
			vote(id, "for", BEN),
			close(id),
		]);
		expect(ended).toEqual({ outcome: "closed" });
		const { voted } = (await viewOf(id, EDITOR))!;
		const kept = await db().select().from(namedVote);
		expect(kept).toHaveLength(voted);
		expect(kept.some(({ personId }) => personId === "P-1")).toBe(
			mine.outcome === "counted",
		);
	});

	it("can be written again when the protocol did not take it", async () => {
		await start();
		const { id } = await opened("counts");
		await close(id);
		const text = motionsInText;
		motionsInText = [];
		await host!.deliverEvents();
		expect((await viewOf(id, EDITOR))!.written).toBe("failed");
		const write = () => run("write", inBallot(id), EDITOR);
		expect(await write()).toEqual({ written: false });
		motionsInText = text;
		// While the protocol is being published the attempt fails, and the state stays.
		recordFails = true;
		await expect(write()).rejects.toThrow("being published");
		recordFails = false;
		expect(await write()).toEqual({ written: true });
		// The page and the event at the same moment write it once.
		await db().update(ballot).set({ written: "pending" });
		await Promise.all([write(), write()]);
		expect(recorded).toHaveLength(2);
		expect(await run("write", inBallot(NOWHERE), EDITOR)).toEqual({
			written: false,
		});
	});

	it("does not touch a protocol that was published or deleted in the meantime", async () => {
		await start([protocol({ status: "published" })]);
		for (const protocolId of [P1, P2]) {
			await db().insert(ballot).values({
				id: crypto.randomUUID(),
				protocolId,
				motionId: "M-1",
				question: "",
				mode: "counts",
				state: "closed",
				openedAt: Temporal.Now.instant(),
				heads: 0,
				weight: 0,
				written: "pending",
			});
		}
		for (const row of await db().select().from(ballot)) {
			expect(
				await run(
					"write",
					{ protocol: row.protocolId!, ballot: row.id },
					EDITOR,
				),
			).toEqual({ written: false });
		}
		expect(recorded).toEqual([]);
		expect(await overview(EDITOR)).toMatchObject({
			live: false,
			ballots: [{ written: "failed" }],
		});
	});

	it("can be a cancellation, which deletes the votes and writes nothing", async () => {
		await start();
		const cancel = (id: string) =>
			run<{ outcome: string }>("cancel", inBallot(id), EDITOR);
		const secret = await opened("secret");
		const [paper] = (await collect(secret.id, ADA)) as [Ready];
		await cast(secret.id, paper, "for");
		expect(await cancel(secret.id)).toEqual({ outcome: "done" });
		expect(await cancel(secret.id)).toEqual({ outcome: "gone" });
		expect(await cancel(NOWHERE)).toEqual({ outcome: "gone" });
		await host!.deliverEvents();
		expect(recorded).toEqual([]);
		expect((await overview(EDITOR)).ballots).toEqual([]);
		expect(await db().select().from(voter)).toEqual([]);
		expect(await db().select().from(spentToken)).toEqual([]);
		expect(await db().select().from(ballot)).toEqual([
			expect.objectContaining({ state: "cancelled", for: 0, sealedKey: null }),
		]);
		// The motion can be voted on again.
		expect(await open("secret")).toEqual({});
	});

	it("goes with its protocol", async () => {
		await start([protocol(), protocol({ id: P2 })]);
		await opened("named");
		await open("named", "M-1", P2);
		await host!.hooks.core.run(
			"protocol.delete",
			{ protocolId: P1, typeId: "board" },
			{ tx: {} as never },
		);
		await host!.deliverEvents();
		const left = await db().select().from(ballot);
		expect(left.map(({ protocolId }) => protocolId)).toEqual([P2]);
	});
});

// -- Who sees what --------------------------------------------------------------------------------------

describe("the votes of a protocol", () => {
	it("are shown to whoever reads the internal version, and else only to their voters", async () => {
		await start();
		const { id } = await opened("named");
		await opened("counts", "M-2");
		// Ada reads the internal version, Ben only the public one.
		expect((await overview(ADA)).ballots).toHaveLength(2);
		expect(
			(await overview(BEN)).ballots.map(({ motionId }) => motionId),
		).toEqual(["M-2", "M-1"]);
		present = [];
		for (const [actor, seen] of [
			[READER, { slug: "board-1", live: true }],
			// To a visitor, a draft does not exist.
			[VISITOR, { live: false }],
		] as const) {
			const answer = await overview(actor);
			expect(answer).toEqual({
				...seen,
				canEdit: false,
				readsAll: false,
				ballots: [],
			});
			const text = JSON.stringify(answer);
			for (const marker of ALL_INTERNAL_MARKERS) {
				expect(text).not.toContain(marker);
			}
		}
		await vote(id, "for", ADA);
		await close(id);
		// A closed ballot keeps those who voted: Ben did not.
		expect(
			(await overview(BEN)).ballots.map(({ motionId }) => motionId),
		).toEqual(["M-2"]);
	});

	it("are none in a protocol that does not exist", async () => {
		await start();
		expect(await overview(EDITOR, P2)).toEqual({
			live: false,
			canEdit: false,
			readsAll: false,
			ballots: [],
		});
	});

	it("come in the page before JavaScript runs", () => {
		expect(server.pages).toEqual({ "/votes": { load: "overview" } });
	});
});

// -- The engine for other plugins -----------------------------------------------------------------------

describe("the engine for other plugins", () => {
	const engine = () => host!.exportsOf(ID) as BallotsExports;
	const voters = [
		{ personId: "P-1", heads: 2, weight: 7, represented: ["P-9"] },
		{ personId: "P-2", heads: 1, weight: 1, represented: [] },
	];
	const question = "A resolution";

	it("runs a named vote on a subject of theirs, with a deadline", async () => {
		await start();
		const closesAt = Temporal.Now.instant().add({ hours: 1 });
		const input = {
			ref: "circulation/1",
			question,
			mode: "named" as const,
			voters,
			closesAt,
		};
		const { ballotId } = (await engine().open(input))!;
		expect(await engine().open(input)).toBeUndefined();
		const vote = { ballotId, personId: "P-1", option: "for" as const };
		expect(await engine().vote(vote)).toBe("counted");
		expect(await engine().get(ballotId)).toEqual({
			ballotId,
			state: "open",
			mode: "named",
			heads: 3,
			weight: 8,
			voted: 2,
		});
		// It is no ballot of a protocol, so the actions of one do not reach it.
		expect(await close(ballotId)).toEqual({ outcome: "gone" });

		const job = {
			name: `${ID}/close-due`,
			payload: { ballotId },
			key: ballotId,
		};
		expect(host!.enqueued).toEqual([job]);
		// The event queues it again, under the same key.
		await host!.deliverEvents();
		expect(host!.enqueued).toEqual([job, job]);
		await host!.runJob(ID, "close-due", { ballotId });
		await host!.runJob(ID, "close-due", { ballotId });
		await host!.deliverEvents();
		expect(await engine().get(ballotId)).toMatchObject({
			state: "closed",
			result: {
				counts: { for: 2, against: 0, abstain: 0 },
				weights: { for: 7, against: 0, abstain: 0 },
			},
		});
		expect(await engine().close(ballotId)).toBe("gone");
		expect(recorded).toEqual([]);
		// The subject can be put to the vote again.
		expect(await engine().open({ ...input, voters: [] })).toBeDefined();
	});

	it("lets voters replace a vote by name where the ballot allows it", async () => {
		await start();
		const input = {
			ref: "poll/2",
			question,
			mode: "named",
			changeable: true,
			voters,
		} as const;
		const { ballotId } = (await engine().open(input))!;
		const own = () => engine().forVoter({ ballotId, personId: "P-1" });
		expect(await own()).toMatchObject({ status: "open", changeable: true });
		expect(await own()).not.toHaveProperty("choice");
		const vote = (option: string) =>
			engine().vote({ ballotId, personId: "P-1", option });
		expect(await vote("for")).toBe("counted");
		expect(await vote("against")).toBe("counted");
		expect(await own()).toMatchObject({ status: "done", choice: "against" });
		// Nobody but the voter learns the vote before the end.
		expect(await engine().get(ballotId)).toMatchObject({ changeable: true });
		expect(await engine().get(ballotId)).not.toHaveProperty("result");
		expect(await engine().votesOf(ballotId)).toBeUndefined();
		expect(await engine().close(ballotId)).toBe("closed");
		expect(await vote("for")).toBe("closed");
		expect(await engine().votesOf(ballotId)).toEqual([
			{ personId: "P-1", option: "against" },
		]);
		const { result } = (await engine().get(ballotId))!;
		expect(result!.counts).toMatchObject({ for: 0, abstain: 0 });
		expect(result!.counts["against"]).toBeGreaterThan(0);
		await expect(
			engine().open({ ...input, ref: "poll/3", mode: "secret" }),
		).rejects.toThrow("Only a vote by name can be changed");
	});

	it("runs a secret vote, whose papers come in at the same route", async () => {
		await start();
		const { ballotId } = (await engine().open({
			ref: "poll/1",
			question,
			mode: "secret",
			voters,
		}))!;
		const { publicKey } = (await engine().get(ballotId))!;
		const blank = await blankPapers(publicKey!, 2);
		const issued = await engine().issue({
			ballotId,
			personId: "P-1",
			blinded: blindedOf(blank),
		});
		const [first, second] = (await signPapers(
			publicKey!,
			blank,
			(issued as { signatures: string[] }).signatures,
		)) as [Ready, Ready];
		expect(await cast(ballotId, first, "for")).toEqual({ outcome: "counted" });
		const { token, signature } = second;
		expect(
			await engine().cast({ ballotId, token, signature, option: "against" }),
		).toBe("counted");
		expect(await engine().close(ballotId)).toBe("closed");
		const summary = (await engine().get(ballotId))!;
		expect(summary.result).toEqual({
			counts: { for: 1, against: 1, abstain: 0 },
		});
		expect(summary).not.toHaveProperty("publicKey");
		expect(await engine().votesOf(ballotId)).toBeUndefined();
	});

	const COLOURS = [
		{ id: "red", label: "Red" },
		{ id: "blue", label: "Light blue" },
		{ id: "none", label: "None of them" },
	];
	/** The events the plugin told others of in all tests so far, the oldest first. */
	const outbox = () =>
		// raw-sql: the plugin's role may only insert into its outbox.
		host!.admin<{ name: string; payload: unknown }[]>`
			SELECT name, payload FROM plugin_tingbok_ballots._outbox ORDER BY id`;
	/** Opens a ballot on colours. */
	const poll = async (mode: "named" | "secret", ref = "poll/9") =>
		(await engine().open({ ref, question, options: COLOURS, mode, voters }))!
			.ballotId;
	/** Collects the papers of a voter. */
	const papersOf = async (
		ballotId: string,
		personId: string,
		heads: number,
	) => {
		const { publicKey } = (await engine().forVoter({ ballotId, personId }))!;
		const blank = await blankPapers(publicKey!, heads);
		const issued = await engine().issue({
			ballotId,
			personId,
			blinded: blindedOf(blank),
		});
		const { signatures } = issued as { signatures: string[] };
		return (await signPapers(publicKey!, blank, signatures)) as Ready[];
	};

	it("counts options of their own by name, by heads and by weight", async () => {
		await start();
		const ballotId = await poll("named");
		const vote = (personId: string, option: string) =>
			engine().vote({ ballotId, personId, option });
		// Neither the options of a motion nor a name that every object has.
		for (const option of ["for", "constructor", "Red"]) {
			expect(await vote("P-1", option)).toBe("invalid");
		}
		expect(await vote("P-1", "blue")).toBe("counted");
		expect(await vote("P-2", "red")).toBe("counted");
		expect(await engine().get(ballotId)).toMatchObject({
			options: COLOURS,
			voted: 3,
		});
		expect(await engine().close(ballotId)).toBe("closed");
		const { result } = (await engine().get(ballotId))!;
		expect(result).toEqual({
			counts: { red: 1, blue: 2, none: 0 },
			weights: { red: 1, blue: 7, none: 0 },
		});
		// In the order in which they were given.
		expect(Object.keys(result!.counts)).toEqual(["red", "blue", "none"]);
		expect(Object.keys(result!.weights!)).toEqual(["red", "blue", "none"]);
	});

	it("keeps a paper whose vote names no option", async () => {
		await start();
		const ballotId = await poll("secret");
		const [paper] = (await papersOf(ballotId, "P-2", 1)) as [Ready];
		expect(await cast(ballotId, paper, "for")).toEqual({ outcome: "invalid" });
		expect(await db().select().from(spentToken)).toEqual([]);
		expect(await cast(ballotId, paper, "red")).toEqual({ outcome: "counted" });
		expect(await cast(ballotId, paper, "blue")).toEqual({ outcome: "already" });
		await engine().close(ballotId);
		expect((await engine().get(ballotId))!.result).toEqual({
			counts: { red: 1, blue: 0, none: 0 },
		});
	});

	it("counts all votes that arrive at the same moment", async () => {
		await start();
		const ballotId = await poll("secret");
		const papers = [
			...(await papersOf(ballotId, "P-1", 2)),
			...(await papersOf(ballotId, "P-2", 1)),
		];
		// Each paper is sent twice, as by a browser that got no answer.
		const sent = await Promise.all(
			[...papers, ...papers].map((paper) => cast(ballotId, paper, "blue")),
		);
		const outcomes = sent.map(
			(answer) => (answer as { outcome: string }).outcome,
		);
		expect(outcomes.sort()).toEqual([
			...papers.map(() => "already"),
			...papers.map(() => "counted"),
		]);
		await engine().close(ballotId);
		expect((await engine().get(ballotId))!.result!.counts).toEqual({
			red: 0,
			blue: 3,
			none: 0,
		});
	});

	it("stores nothing that joins a person to a vote on such options", async () => {
		await start();
		const ballotId = await poll("secret");
		const own = await papersOf(ballotId, "P-1", 2);
		const [other] = (await papersOf(ballotId, "P-2", 1)) as [Ready];
		await cast(ballotId, other, "red");
		await cast(ballotId, own[1]!, "blue");
		await cast(ballotId, own[0]!, "none");
		const papers = [...own, other];
		const voterRows = JSON.stringify(await db().select().from(voter));
		const tokens = await db().select().from(spentToken);
		// A used paper holds its token and its ballot, and not what was voted on it.
		expect(tokens.map((row) => Object.keys(row))).toEqual(
			papers.map(() => ["ballotId", "token"]),
		);
		expect(tokens.map(({ token }) => token).sort()).toEqual(
			papers.map(({ token }) => token).sort(),
		);
		expect(tokens.every((row) => row.ballotId === ballotId)).toBe(true);
		for (const { token, signature } of papers) {
			expect(voterRows).not.toContain(token);
			expect(voterRows).not.toContain(signature);
		}
		expect(await db().select().from(namedVote)).toEqual([]);
		// Only sums, in the one row of the ballot, and nobody is told of them before the end.
		const [row] = await db().select().from(ballot);
		expect(row!.optionCounts).toEqual({ red: 1, blue: 1, none: 1 });
		expect(await engine().get(ballotId)).not.toHaveProperty("result");
		// raw-sql: reads the system column that names the transaction which wrote a row.
		const written = await host!.admin`
			SELECT xmin::text FROM plugin_tingbok_ballots.voter WHERE issued IS NOT NULL
			UNION ALL SELECT xmin::text FROM plugin_tingbok_ballots.spent_token`;
		expect(new Set(written.map((entry) => entry["xmin"])).size).toBe(5);
		expect(
			JSON.stringify([host!.logs, host!.events, await outbox()]),
		).not.toMatch(new RegExp(papers.map(({ token }) => token).join("|")));

		await engine().close(ballotId);
		expect(await db().select().from(voter)).toEqual([]);
		expect(await db().select().from(spentToken)).toEqual([]);
	});

	it("shows a voter their own part, and nobody else", async () => {
		await start();
		const named = await poll("named");
		const part = (ballotId: string, personId = "P-1") =>
			engine().forVoter({ ballotId, personId });
		expect(await part(named)).toEqual({
			ballotId: named,
			mode: "named",
			options: COLOURS,
			personId: "P-1",
			heads: 2,
			status: "open",
		});
		await engine().vote({ ballotId: named, personId: "P-1", option: "red" });
		expect(await part(named)).toMatchObject({ status: "done" });
		expect(await part(named, "P-3")).toBeUndefined();
		await engine().close(named);
		expect(await part(named)).toBeUndefined();
		expect(await part(NOWHERE)).toBeUndefined();

		const { ballotId } = (await engine().open({
			ref: "poll/10",
			question,
			mode: "secret",
			voters,
		}))!;
		const own = (await part(ballotId))!;
		expect(own).toMatchObject({ mode: "secret", status: "open" });
		expect(own.publicKey).toBeTruthy();
		expect(own).not.toHaveProperty("options");
		await papersOf(ballotId, "P-1", 2);
		expect(await part(ballotId)).toMatchObject({ status: "done" });
	});

	it("shows no voting box for a vote that is held in the room", async () => {
		await start();
		present = [{ id: "P-1" }];
		const { id } = await opened("roll-call");
		expect(
			await engine().forVoter({ ballotId: id, personId: "P-1" }),
		).toBeUndefined();
	});

	it("finds the votes on a subject, the newest first, and only those of the plugin that asks", async () => {
		await start();
		const first = await poll("named", "poll/1");
		await engine().cancel(first);
		const second = await poll("named", "poll/1");
		const other = await poll("named", "poll/2");
		const ids = async (ref: string) =>
			(await engine().find(ref)).map(({ ballotId }) => ballotId);
		expect(await ids("poll/1")).toEqual([second, first]);
		expect(await ids("poll/2")).toEqual([other]);
		expect(await ids("poll/3")).toEqual([]);
		expect((await engine().find("poll/1"))[1]).toEqual({
			ballotId: first,
			state: "cancelled",
			mode: "named",
			options: COLOURS,
			heads: 3,
			weight: 8,
			voted: 0,
		});
		// Another plugin may use the same reference, for an open ballot of its own.
		await db()
			.update(ballot)
			.set({ subjectPlugin: "acme:polls" as PluginId })
			.where(eq(ballot.id, second));
		expect(await ids("poll/1")).toEqual([first]);
		expect(await poll("named", "poll/1")).toBeDefined();
		await expect(poll("named", "poll/1")).rejects.toThrow();
	});

	it("tells of a vote with the plugin that runs it", async () => {
		await start();
		const ballotId = await poll("named");
		await engine().close(ballotId);
		const told = (await outbox()).filter(
			({ payload }) => (payload as { ballotId: string }).ballotId === ballotId,
		);
		expect(told.map(({ name }) => name)).toEqual([
			`${ID}/ballot.opened`,
			`${ID}/ballot.closed`,
		]);
		for (const { payload } of told) {
			expect(payload).toEqual({
				ballotId,
				plugin: expect.any(String),
				ref: "poll/9",
			});
		}
	});

	it("refuses options that cannot be told apart", async () => {
		await start();
		const [red] = COLOURS;
		await expect(
			engine().open({
				ref: "poll/9",
				question,
				options: [red!, red!],
				mode: "named",
				voters,
			}),
		).rejects.toThrow(RangeError);
	});

	it("cancels a vote, and knows nothing of others", async () => {
		await start();
		const { ballotId } = (await engine().open({
			ref: "poll/2",
			question,
			mode: "named",
			voters,
		}))!;
		expect(await engine().cancel(ballotId)).toBe(true);
		expect(await engine().cancel(ballotId)).toBe(false);
		expect(await engine().get(NOWHERE)).toBeUndefined();
		// The events of a ballot that is gone lead nowhere.
		await db().delete(ballot);
		await host!.deliverEvents();
		expect(host!.enqueued).toEqual([]);
	});
});

// -- The dataset ----------------------------------------------------------------------------------------

const KEY = `${ID}/votes`;

/** Named votes of three closed ballots around a cutoff, and an open one that is no record yet. */
async function seed(): Promise<DatasetSeed> {
	await start([protocol(), protocol({ id: P2 })]);
	const add = async (
		subject:
			| { protocolId: string; motionId: string }
			| { subjectPlugin: PluginId; subjectRef: string },
		closedAt: string | undefined,
		entries: [personId: string, represented: string[]][],
	) => {
		const id = crypto.randomUUID();
		await db()
			.insert(ballot)
			.values({
				id,
				...subject,
				question: "Shall we?",
				mode: "named",
				state: closedAt === undefined ? "open" : "closed",
				openedAt: Temporal.Instant.from("2026-12-01T00:00:00Z"),
				closedAt:
					closedAt === undefined ? null : Temporal.Instant.from(closedAt),
				heads: 5,
				weight: 5,
			});
		for (const [personId, represented] of entries) {
			const key = { ballotId: id, personId };
			await db()
				.insert(voter)
				.values({ ...key, heads: 1, weight: 1, represented });
			await db()
				.insert(namedVote)
				.values({ ...key, option: "for", byEditor: false });
		}
	};
	const of = (protocolId: string, motionId = "M-1") => ({
		protocolId,
		motionId,
	});
	await add(of(P1), "2026-12-05T10:00:00Z", [
		["P-1", []],
		["P-2", ["P-3"]],
	]);
	await add(of(P2), "2026-12-15T10:00:00Z", [
		["P-1", []],
		["P-2", []],
	]);
	await add(
		{ subjectPlugin: "acme:polls" as PluginId, subjectRef: "poll/1" },
		"2026-12-15T10:00:00Z",
		[["P-2", []]],
	);
	await add(of(P1, "M-2"), undefined, [["P-1", []]]);
	const seeded = host!;
	// The check closes this host.
	host = undefined;
	return {
		host: seeded,
		cutoff: Temporal.Instant.from("2026-12-10T00:00:00Z"),
		owners: { person: "P-1", protocol: P1 },
	};
}

for (const check of datasetChecks({ dataset: KEY, setup: seed })) {
	it(check.name, check.run);
}

describe("the export of a person", () => {
	const disclose = async (person: string) => {
		const { host: seeded } = await seed();
		host = seeded;
		const { refs } = await seeded.datasets.list(KEY, {
			limit: 10,
			owner: { kind: "person", id: person },
		});
		return seeded.datasets.disclose(KEY, {
			ids: refs.map(({ id }) => id),
			subject: { person: [person] },
			locale: "en",
			timeZone: "UTC",
		});
	};

	it("names the option of another plugin as the voter read it", async () => {
		const { host: seeded } = await seed();
		host = seeded;
		await db()
			.update(ballot)
			.set({
				options: [
					{ id: "a", label: "The red one" },
					{ id: "b", label: "The blue one" },
				],
				optionCounts: { a: 1, b: 0 },
			})
			.where(eq(ballot.subjectRef, "poll/1"));
		const [poll] = await db()
			.select()
			.from(ballot)
			.where(eq(ballot.subjectRef, "poll/1"));
		await db()
			.update(namedVote)
			.set({ option: "a" })
			.where(eq(namedVote.ballotId, poll!.id));
		const { refs } = await seeded.datasets.list(KEY, {
			limit: 10,
			owner: { kind: "person", id: "P-2" },
		});
		const own = JSON.stringify(
			await seeded.datasets.disclose(KEY, {
				ids: refs.map(({ id }) => id),
				subject: { person: ["P-2"] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(own).toContain("The red one");
		expect(own).not.toContain("The blue one");
	});

	it("names their own votes, and that somebody voted for them", async () => {
		const own = JSON.stringify(await disclose("P-2"));
		expect(own).toContain("Voted in a named vote");
		expect(own).toContain("Shall we?");
		expect(own).not.toContain("P-3");
		const represented = JSON.stringify(await disclose("P-3"));
		expect(represented).toContain("Represented in a named vote");
		expect(represented).not.toContain("P-2");
	});
});

it("leaves a ballot of an unknown id alone", async () => {
	await start();
	const now = Temporal.Now.instant();
	const inTransaction = <T>(work: (tx: PluginDb) => Promise<T>) =>
		db().transaction(work);
	const gone = { ballotId: NOWHERE };
	expect(await inTransaction((tx) => cancelBallot(tx, { ...gone, now }))).toBe(
		false,
	);
	expect(
		await inTransaction((tx) =>
			voteNamed(tx, { ...gone, personId: "P-1", option: "for" }),
		),
	).toBe("closed");
	expect(
		await inTransaction((tx) =>
			castPaper(tx, { ...gone, token: "", signature: "", option: "for" }),
		),
	).toBe("closed");
	expect(
		await db().select().from(ballot).where(eq(ballot.id, NOWHERE)),
	).toEqual([]);
});
