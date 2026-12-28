import {
	ActionAbort,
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
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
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
import { minutesPlugins, writeText } from "../../tests/helpers/minutes.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import type { declared } from "./actions.ts";
import { fileKey } from "./datasets.ts";
import manifest from "./manifest.ts";
import { participant, resolution } from "./schema.ts";
import server, { fileName } from "./server.ts";
import type { KindTerms } from "./terms.ts";
import { FILE_BYTES_MAX, FILES_MAX, KINDS_MAX } from "./types.ts";

const ID = "tingbok:circulation" as PluginId;
const BALLOTS = "tingbok:ballots" as PluginId;
const MOTIONS = "builtin:motions" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const MEETINGS = "builtin:meetings" as PluginId;
const BASE = "https://t.example.org";

const SYSTEM: ActorRef = { kind: "system" };
const user = (id: string): ActorRef => ({ kind: "user", id });
/** Manages the meeting types. */
const ADMIN = user("admin");
/** Manages the board only. */
const MANAGER = user("manager");
/** Edits the board's protocols and is no voter. */
const EDITOR = user("editor");
/** Reads the internal parts of the board's protocols. */
const READER = user("reader");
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
let events = new Map<string, Record<string, unknown>>();
const kinds: string[] = [];
const calendar = small("builtin:calendar", "0.11.0", () => ({
	registerSourceKind: ({ id }: { id: string }) => void kinds.push(id),
	upsertEvent: async (event: { sourceKey: string }) => {
		events.set(event.sourceKey, event as never);
		return {};
	},
	removeEvent: async (key: string) => void events.delete(key),
}));
/** The approvals of minutes, by protocol. */
let approvals: Record<string, { state: string; reference?: string }> = {};
let approve: () => void = () => undefined;
/** What a plugin reads of the protocols: the host keeps what plugins write apart from what the test gave. */
let latestTexts: ServerContext["protocols"];
const meetings = small(MEETINGS, "0.12.0", (ctx) => {
	latestTexts = ctx.protocols;
	return {
		approvalOf: async (id: string) => approvals[id],
		approveByCirculation: async (id: string, reference: string) => {
			approve();
			approvals[id] = { state: "circulation", reference };
			return { approved: true };
		},
	};
});
const attendance = small("builtin:attendance", "0.9.0", () => ({
	electorateNow: async () => [],
}));

const migrationsIn = (path: string) =>
	fileURLToPath(new URL(path, import.meta.url));
const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: migrationsIn("./drizzle"),
};
const required = [...minutesPlugins, attendance, ballotsPlugin, plugin];
const all = [...required, mail, calendar, meetings];

for (const check of conformanceChecks({
	plugins: all,
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

const protocols: TestProtocol[] = [];
const options = {
	database: databaseFromEnv(env),
	baseUrl: BASE,
	timeZone: "Europe/Berlin",
	protocols,
	protocolAccess: { internal: ["reader"], edit: ["admin", "editor"] },
	types: [
		{
			id: "board",
			name: "Board",
			internalReaders: ["admin", "manager", "editor", "reader"],
		},
		{ id: "club", name: "Club", internalReaders: ["admin", "manager"] },
	],
	users: ["admin", "editor", "reader", "ada", "ben", "stranger"].map((id) => ({
		id,
		name: id,
		email: `${id}@example.org`,
		locale: id === "ben" ? "de" : "en",
	})),
	permits: (
		actor: { kind: string; id?: string },
		permission: string,
		resource?: { typeId?: string },
	) => {
		if (permission === "core:meeting-type.manage") {
			return (
				actor.id === "admin" ||
				(actor.id === "manager" && resource?.typeId === "board")
			);
		}
		if (permission !== "core:protocol.edit") return true;
		return (
			actor.id === "admin" ||
			(actor.id === "editor" && resource?.typeId === "board")
		);
	},
};
const host: TestHost = await createTestHost({
	plugins: all,
	...options,
} as never);
afterAll(() => host.close());
// The hosts of the checks above come later.
const texts = latestTexts!;
it("starts with everything it can use", () => {
	expect([...host.failures]).toEqual([]);
	expect(new Set(kinds)).toEqual(new Set(["deadline"]));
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
const ada = await guest("Ada Adler", { handle: "ada", email: "ada@x.example" });
const ben = await guest("Ben Brandt", {
	email: "ben@x.example",
	reminders: false,
});
const cleo = await guest("Cleo Curie", { email: "cleo@x.example" });
const dora = await guest("Dora Dorn");
await people((directory) => directory.linkPerson(ada, "ada"));
await people((directory) => directory.linkPerson(ben, "ben"));
const groupOf = async (handle: string, members: [string, number?][]) => {
	const { groupId } = await people((directory) =>
		directory.createGroup({ handle, displayName: handle }),
	);
	await people((directory) =>
		directory.setMembers(
			groupId,
			members.map(([personId, weight]) => ({
				personId,
				...(weight === undefined ? {} : { weight }),
			})),
		),
	);
	return groupId;
};
const trio = await groupOf("trio", [[ada, 3], [ben], [cleo]]);
const everybody = await groupOf("everybody", [[ada], [ben], [cleo], [dora]]);
const nobody = await groupOf("nobody", []);

const share = (more: object = {}) => ({
	conditions: [
		{
			kind: "share",
			basis: "cast",
			threshold: { num: 1, den: 2, strict: true },
			abstentions: "ignore",
			...more,
		},
	],
});
await host.settingsOf(MOTIONS)!.global.set(
	{
		categories: [
			{ key: "simple", label: "Simple majority", rule: share() },
			{ key: "weights", label: "By weight", rule: share({ weighted: true }) },
			{
				key: "quorum",
				label: "With a quorum",
				rule: { ...share(), quorum: { min: 3 } },
			},
		].map((category) => ({ ...category, autoApply: false })),
	} as never,
	{} as never,
);

type Answers = {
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
): Promise<Answers[N]> {
	return (await host.as(actor, () =>
		host.db(ID).transaction(async (tx) =>
			host.action(ID, name)!.def.handler(input as never, {
				db: tx,
				actor: actor as never,
			}),
		),
	)) as Answers[N];
}

const KIND: KindTerms = {
	name: "Decision of the board",
	groupId: trio,
	category: "simple",
	participation: 0,
	unanimous: false,
	mode: "named",
	changeable: false,
	links: true,
	names: false,
	days: 7,
	remindDays: 2,
	recordTypeId: "board",
	heading: "Resolutions by circulation",
};
async function kindOf(more: Partial<KindTerms> = {}): Promise<string> {
	const before = (await call(ADMIN, "kinds", { typeId: "board" })).kinds;
	expect(
		await call(ADMIN, "saveKind", { typeId: "board", ...KIND, ...more }),
	).toEqual({});
	const { kinds: after } = await call(ADMIN, "kinds", { typeId: "board" });
	return after.find(({ id }) => !before.some((old) => old.id === id))!.id;
}
const DRAFT = {
	typeId: "board",
	title: "New laptop",
	body: "We buy a laptop.",
	deadline: "2027-03-28T18:00",
};
async function draftOf(
	kindId: string,
	more: Record<string, unknown> = {},
): Promise<string> {
	const { id } = await call(EDITOR, "saveDraft", { ...DRAFT, kindId, ...more });
	return id!;
}
const inBoard = (id: string) => ({ typeId: "board", id });
/** Lets the outbox run dry: what a plugin reports, and what others report about it. */
async function settle() {
	for (let round = 0; round < 5; round += 1) await host.deliverEvents();
}
/** Starts the vote on a new resolution of a new kind. */
async function started(
	kind: Partial<KindTerms> = {},
	draft: Record<string, unknown> = {},
): Promise<string> {
	const id = await draftOf(await kindOf(kind), draft);
	expect(await call(EDITOR, "start", inBoard(id))).toEqual({});
	await settle();
	return id;
}
const see = async (actor: ActorRef, id: string) =>
	(await call(actor, "resolution", { id })).resolution;
/** The token of the personal link in the newest mail to somebody. */
const tokenIn = (address: string) =>
	new URL(
		mails.findLast(({ to }) => to === address)!.text!.match(/https:\S+/)![0],
	).searchParams.get("token")!;
const vote = (actor: ActorRef, id: string, option: string) =>
	call(actor, "vote", { id, option });
const voteBy = (token: string, option: string) =>
	call(NOBODY, "vote", { token, option });
const row = async (id: string) =>
	(
		await host
			.db(ID)
			.select()
			.from(resolution)
			.where(eq(resolution.number, Number(id.slice(2))))
	)[0]!;
const motion = (actor: ActorRef, id: string) =>
	host.as(actor, () =>
		(host.exportsOf(MOTIONS) as PluginExports["builtin:motions"]).get(id),
	);
const fire = async (point: string, payload: Record<string, unknown>) => {
	await host
		.db(ID)
		.transaction((tx) =>
			host.hooks.run(point as never, payload as never, { tx } as never),
		);
	await settle();
};

/** An event of the plugin that arrives once more, or late. */
const again = async (name: string, payload: object) => {
	await host.admin`INSERT INTO plugin_tingbok_circulation._outbox (name, payload) VALUES (${`tingbok:circulation/resolution.${name}`}, ${host.admin.json(payload as never)})`;
	await settle();
};

let made = 0;
/** A protocol of the board; planned, unless something else is given. */
function protocolOf(more: Partial<TestProtocol> = {}): TestProtocol {
	made += 1;
	const protocol: TestProtocol = {
		id: `p-${made}`,
		slug: `bd-${made}`,
		typeId: "board",
		date: "2027-04-10",
		status: "planned",
		publicText: "",
		internalText: "",
		...more,
	};
	protocols.push(protocol);
	return protocol;
}
const textOf = async ({ id }: TestProtocol) =>
	(await host.as(SYSTEM, () => texts.readText(id, { version: "internal" })))!;
/** Compiles a protocol with the text it has now. */
async function compile(protocol: TestProtocol, text?: string) {
	writeText(protocol, text ?? (await textOf(protocol)), manifest);
	await fire("protocol.compiled", {
		protocolId: protocol.id,
		typeId: protocol.typeId!,
	});
}

beforeEach(async () => {
	now = NOON;
	mailWorks = true;
	approve = () => undefined;
	approvals = {};
	await settle();
	await host.admin`DELETE FROM plugin_tingbok_circulation.resolution`;
	await host.admin`DELETE FROM plugin_tingbok_circulation.kind`;
	mails = [];
	events = new Map();
	protocols.length = 0;
});

describe("the kinds of resolutions", () => {
	it("belong to a meeting type and are managed with it", async () => {
		const id = await kindOf({ name: "B" });
		await kindOf({ name: "A", mode: "secret", changeable: true, names: true });
		const all = await call(ADMIN, "kinds", { typeId: "board" });
		expect(all.kinds.map(({ name }) => name)).toEqual(["A", "B"]);
		// A secret vote is final and has no names.
		expect(all.kinds[0]).toMatchObject({ changeable: false, names: false });
		expect(all.groups).toContainEqual({ id: trio, name: "trio" });
		expect(all.categories).toContainEqual({
			id: "weights",
			name: "By weight",
			weighted: true,
		});
		expect(all.types).toEqual([
			{ id: "board", name: "Board" },
			{ id: "club", name: "Club" },
		]);
		expect(
			await call(ADMIN, "saveKind", { typeId: "board", ...KIND, id, days: 3 }),
		).toEqual({});
		expect(
			(await call(ADMIN, "kinds", { typeId: "board" })).kinds[1],
		).toMatchObject({ id, name: KIND.name, days: 3 });
		expect((await call(ADMIN, "kinds", { typeId: "club" })).kinds).toEqual([]);
		// Somebody who manages one type records only in that one.
		expect((await call(MANAGER, "kinds", { typeId: "board" })).types).toEqual([
			{ id: "board", name: "Board" },
		]);
	});

	it("are refused when they could not work", async () => {
		const save = (more: object, typeId = "board") =>
			call(ADMIN, "saveKind", { typeId, ...KIND, ...more });
		const id = await kindOf();
		expect(await save({ id: "x" })).toEqual({ problem: "gone" });
		expect(await save({ id }, "club")).toEqual({ problem: "gone" });
		expect(await save({ groupId: "G-0" })).toEqual({ problem: "group" });
		expect(await save({ category: "x" })).toEqual({ problem: "category" });
		expect(await save({ category: "weights", mode: "secret" })).toEqual({
			problem: "weighted-secret",
		});
		expect(await save({ recordTypeId: "elsewhere" })).toEqual({
			problem: "record-type",
		});
		for (let index = 1; index < KINDS_MAX; index += 1) await save({});
		expect(await save({})).toEqual({ problem: "too-many" });
	});

	it("can be removed, and what was started keeps its terms", async () => {
		const id = await started();
		const { kindId } = await row(id);
		const remove = (typeId: string) =>
			call(ADMIN, "removeKind", { typeId, id: kindId! });
		expect(await remove("club")).toEqual({ done: false });
		expect(await remove("board")).toEqual({ done: true });
		expect(await remove("board")).toEqual({ done: false });
		expect((await see(ADA, id))!.kind).toBe(KIND.name);
	});

	it("make the page appear in the navigation", async () => {
		const used = (kind: ActorRef["kind"]) =>
			host
				.availabilityPredicates()
				.find(({ key }) => key === `${ID}/used`)!
				.predicate({ kind });
		expect(await used("anonymous")).toBe(false);
		expect(await used("user")).toBe(false);
		await kindOf();
		await settle();
		expect(await used("user")).toBe(true);
	});
});

describe("a draft", () => {
	it("is seen and changed by the editors of its meeting type only", async () => {
		const kindId = await kindOf();
		const id = await draftOf(kindId);
		expect(await see(EDITOR, id)).toMatchObject({
			id,
			state: "draft",
			title: "New laptop",
			typeName: "Board",
			kind: KIND.name,
			timeZone: "Europe/Berlin",
			files: [],
			mayEdit: true,
			mayEnd: false,
		});
		for (const actor of [READER, ADA, STRANGER]) {
			expect(await see(actor, id)).toBeUndefined();
		}
		expect(
			await call(EDITOR, "saveDraft", { ...DRAFT, id, kindId, title: "Desk" }),
		).toEqual({ id });
		const form = await call(EDITOR, "draft", inBoard(id));
		await kindOf({ name: "Another", days: 1 });
		expect(
			(await call(EDITOR, "draft", inBoard(id))).kinds.map(({ name }) => name),
		).toEqual(["Another", KIND.name]);
		expect(form).toEqual({
			typeName: "Board",
			kinds: [{ id: kindId, name: KIND.name, deadline: "2027-03-27T23:59" }],
			timeZone: "Europe/Berlin",
			approvable: [],
			stored: {
				kindId,
				title: "Desk",
				body: DRAFT.body,
				deadline: DRAFT.deadline,
				approves: null,
			},
		});
		expect(
			(await call(EDITOR, "draft", { typeId: "board" })).stored,
		).toBeUndefined();
	});

	it("is refused when something is missing or wrong", async () => {
		const kindId = await kindOf();
		const save = (more: object) =>
			call(EDITOR, "saveDraft", { ...DRAFT, kindId, ...more });
		expect(await save({ id: "R-99999" })).toEqual({ problem: "gone" });
		expect(await save({ title: "" })).toEqual({ problem: "title" });
		expect(await save({ kindId: "x" })).toEqual({ problem: "kind" });
		expect(await save({ deadline: "2027-02-30T10:00" })).toEqual({
			problem: "deadline",
		});
		expect(await save({ approves: "p-0" })).toEqual({ problem: "approves" });
	});

	it("tells who could not vote", async () => {
		const withLinks = await draftOf(await kindOf({ groupId: everybody }));
		expect(await call(EDITOR, "electorate", inBoard(withLinks))).toEqual({
			voters: 4,
			unreachable: ["Dora Dorn"],
		});
		const without = await draftOf(
			await kindOf({ groupId: everybody, links: false }),
		);
		expect(
			(await call(EDITOR, "electorate", inBoard(without))).unreachable,
		).toEqual(["Cleo Curie", "Dora Dorn"]);
		expect(await call(EDITOR, "electorate", inBoard("R-99999"))).toEqual({
			voters: 0,
			unreachable: [],
		});
	});

	it("starts only with a kind, voters and a deadline that work", async () => {
		const start = (id: string) => call(EDITOR, "start", inBoard(id));
		expect(await start("R-99999")).toEqual({ problem: "gone" });
		const kindId = await kindOf({ category: "quorum" });
		const id = await draftOf(kindId);
		await call(ADMIN, "removeKind", { typeId: "board", id: kindId });
		expect((await see(EDITOR, id))!.kind).toBeUndefined();
		expect(await start(id)).toEqual({ problem: "kind" });
		expect(
			await start(await draftOf(await kindOf({ groupId: nobody }))),
		).toEqual({ problem: "no-voters" });
		const late = await draftOf(await kindOf());
		now = Temporal.Instant.from("2027-03-28T16:00:00Z");
		expect(await start(late)).toEqual({ problem: "deadline" });
		now = NOON;
		// The categories changed after the kind was saved.
		const settings = host.settingsOf(MOTIONS)!.global;
		const before = await settings.get();
		const secret = await draftOf(await kindOf({ mode: "secret" }));
		const plain = await draftOf(await kindOf());
		await settings.set(
			{
				categories: [
					{
						key: "simple",
						label: "S",
						rule: share({ weighted: true }),
						autoApply: false,
					},
				],
			} as never,
			{} as never,
		);
		expect(await start(secret)).toEqual({ problem: "weighted-secret" });
		await settings.set(
			{
				categories: [
					{ key: "other", label: "O", rule: share(), autoApply: false },
				],
			} as never,
			{} as never,
		);
		expect(await start(plain)).toEqual({ problem: "category" });
		await settings.set(before as never, {} as never);
	});

	it("can be deleted with its files until its vote starts", async () => {
		const id = await draftOf(await kindOf());
		await upload(id, "offer.pdf");
		const [stored] = (await see(EDITOR, id))!.files;
		expect(await call(EDITOR, "removeDraft", inBoard(id))).toEqual({
			done: true,
		});
		expect(await see(EDITOR, id)).toBeUndefined();
		expect((await download(EDITOR, stored!.id)).status).toBe(404);
		const running = await started();
		expect(await call(EDITOR, "removeDraft", inBoard(running))).toEqual({
			done: false,
		});
	});
});

const route = (method: string) =>
	host.surfaces(ID).routes.find((found) => found.method === method)!.route;
const ask = (
	actor: ActorRef,
	method: string,
	params: Record<string, string>,
	input: unknown,
	query = "",
) =>
	host.as(actor, () =>
		host.db(ID).transaction((tx) =>
			(
				route(method).handler as (
					input: unknown,
					context: unknown,
				) => Promise<unknown>
			)(input, {
				db: tx,
				actor,
				params,
				query: new URLSearchParams(query),
				headers: new Headers(),
				locale: "en",
			}),
		),
	);
const upload = (id: string, name: string, content: BlobPart = "text") => {
	const form = new FormData();
	form.set("file", new File([content], name));
	return ask(EDITOR, "POST", { type: "board", id }, form);
};
const download = async (actor: ActorRef, id: string, query = "") =>
	(await ask(actor, "GET", { id }, undefined, query)) as Response;

describe("the files of a resolution", () => {
	it("are added to a draft and read by whoever sees the resolution", async () => {
		const id = await draftOf(await kindOf());
		expect(await upload(id, "Offer “new” (1).pdf", "The offer")).toEqual({
			id: expect.any(String),
		});
		await upload(id, "b.txt");
		const files = (await see(EDITOR, id))!.files;
		expect(files.map(({ name, size }) => [name, size])).toEqual([
			["b.txt", 4],
			["Offer “new” (1).pdf", 9],
		]);
		const other = files[0]!;
		const offer = files[1]!;
		expect((await download(ADA, offer.id)).status).toBe(404);
		const remove = (file: string) =>
			call(EDITOR, "removeFile", { ...inBoard(id), file });
		expect(await remove(other.id)).toEqual({ done: true });
		expect(await remove(other.id)).toEqual({ done: false });

		await call(EDITOR, "start", inBoard(id));
		await settle();
		expect(await remove(offer.id)).toEqual({ done: false });
		expect(await upload(id, "late.pdf")).toEqual({ problem: "gone" });
		const response = await download(ADA, offer.id);
		expect(await response.text()).toBe("The offer");
		expect(response.headers.get("content-disposition")).toBe(
			"attachment; filename=\"Offer _new_ (1).pdf\"; filename*=UTF-8''Offer%20%E2%80%9Cnew%E2%80%9D%20%281%29.pdf",
		);
		expect(response.headers.get("content-type")).toBe(
			"application/octet-stream",
		);
		const token = `token=${tokenIn("cleo@x.example")}`;
		expect((await download(NOBODY, offer.id, token)).status).toBe(200);
		expect((await download(NOBODY, offer.id, "token=x")).status).toBe(404);
		expect((await download(STRANGER, offer.id)).status).toBe(404);
		expect((await download(ADA, "x")).status).toBe(404);
	});

	it("are refused when they cannot be kept", async () => {
		const id = await draftOf(await kindOf());
		expect(await upload("7", "a.txt")).toEqual({ problem: "gone" });
		expect(
			await ask(EDITOR, "POST", { type: "board", id }, new FormData()),
		).toEqual({ problem: "name" });
		expect(await upload(id, "a/..\u0000/")).toEqual({ problem: "name" });
		expect(await upload(id, "a.txt", "")).toEqual({ problem: "size" });
		expect(
			await upload(id, "a.txt", new Uint8Array(FILE_BYTES_MAX + 1)),
		).toEqual({ problem: "size" });
		for (let index = 0; index < FILES_MAX; index += 1) {
			await upload(id, `${index}.txt`);
		}
		expect(await upload(id, "more.txt")).toEqual({ problem: "too-many" });
	});

	it("have names without folders", () => {
		expect(fileName("C:\\offers\\a.pdf")).toBe("a.pdf");
		expect(fileName(`${"a".repeat(300)}.pdf`)).toHaveLength(200);
	});

	it("are for the editors of the meeting type in the address", () => {
		expect(route("POST")).toMatchObject({ permission: "core:protocol.edit" });
		expect(
			(route("POST").resource as (params: object) => unknown)({
				type: "board",
			}),
		).toEqual({ typeId: "board" });
	});
});

describe("a vote", () => {
	it("invites everybody, with a personal link only for those without an account", async () => {
		const id = await started();
		expect(mails.map(({ to }) => to).sort()).toEqual([
			"ada@example.org",
			"ben@example.org",
			"cleo@x.example",
		]);
		const to = (address: string) => mails.find((sent) => sent.to === address)!;
		expect(to("ada@example.org")).toMatchObject({
			subject: `Please vote: ${id} New laptop`,
			locale: "en",
		});
		expect(to("ada@example.org").text).toContain(
			`${BASE}/x/tingbok/circulation/resolution?id=${id}`,
		);
		expect(to("ada@example.org").text).toContain("Sunday, March 28, 2027");
		expect(to("ada@example.org").text).not.toContain("yours alone");
		expect(to("ben@example.org").subject).toBe(
			`Bitte abstimmen: ${id} New laptop`,
		);
		expect(to("cleo@x.example").text).toContain(
			`${BASE}/p/x/tingbok/circulation/vote?token=`,
		);
		expect(to("cleo@x.example").text).toContain("yours alone");
		// No mail holds the text of the resolution.
		expect(JSON.stringify(mails)).not.toContain(DRAFT.body);
		// The database holds the token sealed.
		const stored = await host.db(ID).select().from(participant);
		expect(JSON.stringify(stored)).not.toContain(tokenIn("cleo@x.example"));

		expect([...events.values()]).toEqual([
			expect.objectContaining({
				title: `${id} New laptop`,
				start: Temporal.PlainDateTime.from("2027-03-28T18:00"),
				audience: { users: expect.arrayContaining(["ada", "ben"]) },
			}),
		]);
		expect(host.enqueued).toContainEqual(
			expect.objectContaining({
				name: `${ID}/remind`,
				payload: { id: (await row(id)).id },
			}),
		);
	});

	it("goes without mail, calendar entries and a reminder where there are none", async () => {
		mailWorks = false;
		const jobs = host.enqueued.length;
		const quartet = await groupOf("contacts", [[cleo], [dora]]);
		await started({ groupId: quartet, remindDays: 0 });
		expect(mails).toEqual([]);
		expect(events.size).toBe(0);
		expect(
			host.enqueued.slice(jobs).filter(({ name }) => name === `${ID}/remind`),
		).toEqual([]);
	});

	it("reminds those who have not voted and take reminders", async () => {
		const id = await started();
		await vote(ADA, id, "for");
		mails = [];
		const remind = async () =>
			host.runJob(ID, "remind", { id: (await row(id)).id });
		await remind();
		await remind();
		expect(mails.map(({ to }) => to)).toEqual(["cleo@x.example"]);
		expect(mails[0]!.subject).toBe(`Your vote is missing: ${id} New laptop`);
		await call(EDITOR, "close", inBoard(id));
		mails = [];
		await remind();
		await host.runJob(ID, "remind", { id: "x" });
		expect(mails).toEqual([]);
	});

	it("ends once everybody has voted, and tells nobody how it goes", async () => {
		const id = await started();
		expect(await see(ADA, id)).toMatchObject({
			state: "open",
			turnout: { voted: 0, voters: 3 },
			ballot: { status: "open" },
			comment: "",
			mayEnd: false,
		});
		expect(await see(STRANGER, id)).toBeUndefined();
		expect(await see(READER, id)).not.toHaveProperty("ballot");
		expect(await vote(ADA, id, "for")).toEqual({ outcome: "counted" });
		expect(await vote(ADA, id, "against")).toEqual({ outcome: "already" });
		expect(await vote(STRANGER, id, "for")).toEqual({
			outcome: "not-a-voter",
		});
		expect(await vote(ADA, "R-99999", "for")).toEqual({
			outcome: "not-a-voter",
		});
		expect(await call(ADA, "vote", { option: "for" })).toEqual({
			outcome: "not-a-voter",
		});
		await vote(BEN, id, "against");
		const token = tokenIn("cleo@x.example");
		const open = (await see(READER, id))!;
		expect(open.turnout).toEqual({ voted: 2, voters: 3 });
		expect(open).not.toHaveProperty("result");
		expect(open).not.toHaveProperty("voters");
		expect(await voteBy(token, "for")).toEqual({ outcome: "counted" });
		await settle();

		const over = (await see(ADA, id))!;
		expect(over).toMatchObject({
			state: "accepted",
			result: {
				counts: { for: 2, against: 1, abstain: 0 },
				voters: 3,
				byLink: 1,
				motionId: expect.stringMatching(/^M-\d+$/),
			},
		});
		// Who voted how is for the readers of the internal parts.
		expect(over).not.toHaveProperty("voters");
		expect(await see(READER, id)).toMatchObject({
			voters: {
				for: ["Ada Adler", "Cleo Curie"],
				against: ["Ben Brandt"],
				abstain: [],
			},
			linkVoters: ["Cleo Curie"],
		});
		expect(await vote(ADA, id, "for")).toEqual({ outcome: "closed" });
		expect(events.size).toBe(0);
		expect(
			mails.filter(({ subject }) => /over|beendet/.test(subject)),
		).toHaveLength(3);
		// The link still shows the result.
		const linked = await call(NOBODY, "linked", { token });
		expect(linked.resolution!.state).toBe("accepted");
		expect(linked.resolution).not.toHaveProperty("voters");
		expect(await call(NOBODY, "linked", { token: "x" })).toEqual({});
		expect(await call(NOBODY, "linked")).toEqual({});
		for (const wrong of [{}, { id: "x" }]) {
			expect(await call(ADA, "resolution", wrong)).toEqual({});
		}
	});

	it("runs until the deadline where votes can be changed", async () => {
		const id = await started({ changeable: true });
		for (const actor of [ADA, BEN]) await vote(actor, id, "for");
		await voteBy(tokenIn("cleo@x.example"), "for");
		await settle();
		expect((await see(ADA, id))!.state).toBe("open");
		expect(await vote(BEN, id, "against")).toEqual({ outcome: "counted" });
		expect(await vote(ADA, id, "against")).toEqual({ outcome: "counted" });
		// The engine closes the vote at the deadline.
		const { ballotId } = await row(id);
		now = Temporal.Instant.from("2027-03-28T16:00:00Z");
		await host.runJob(BALLOTS, "close-due", { ballotId });
		// Whoever looks first sees the result, before the event arrived.
		expect(await see(ADA, id)).toMatchObject({
			state: "declined",
			result: { counts: { for: 1, against: 2, abstain: 0 } },
		});
		await settle();
		expect((await row(id)).closedAt).toBe("2027-03-28T16:00:00.000Z");
	});

	it("is no business of the ballots of other plugins", async () => {
		const id = await started();
		await host.admin`INSERT INTO plugin_tingbok_ballots._outbox (name, payload) VALUES ('tingbok:ballots/ballot.closed', ${host.admin.json({ ballotId: randomUUID(), plugin: "acme:other", ref: (await row(id)).id })})`;
		await settle();
		expect((await row(id)).state).toBe("open");
	});

	it("shows its result also when the voting plugin has deleted the votes", async () => {
		const id = await started();
		await vote(ADA, id, "for");
		await call(EDITOR, "close", inBoard(id));
		await settle();
		await host.admin`DELETE FROM plugin_tingbok_ballots.ballot WHERE id = ${(await row(id)).ballotId}`;
		expect(await see(READER, id)).toMatchObject({
			state: "accepted",
			result: { counts: { for: 1 } },
			voters: { for: [], against: [], abstain: [] },
		});
	});

	it("opens when somebody looks before the event arrived", async () => {
		const id = await draftOf(await kindOf());
		await call(EDITOR, "start", inBoard(id));
		expect((await row(id)).ballotId).toBeNull();
		expect(await vote(ADA, id, "for")).toEqual({ outcome: "closed" });
		expect((await see(ADA, id))!.ballot).toMatchObject({ status: "open" });
		const { ballotId } = await row(id);
		await settle();
		expect((await row(id)).ballotId).toBe(ballotId);
		// An attempt that was interrupted before it was noted here.
		await host.db(ID).update(resolution).set({ ballotId: null });
		await see(ADA, id);
		expect((await row(id)).ballotId).toBe(ballotId);
	});

	it("is counted by weight where the category says so", async () => {
		const id = await started({ category: "weights", names: true });
		await vote(ADA, id, "for");
		await vote(BEN, id, "against");
		await voteBy(tokenIn("cleo@x.example"), "against");
		await settle();
		expect(await see(ADA, id)).toMatchObject({
			state: "accepted",
			result: {
				counts: { for: 1, against: 2, abstain: 0 },
				weights: { for: 3, against: 2, abstain: 0 },
			},
		});
	});

	it("is not valid when too few voted", async () => {
		const few = await started({ participation: 50 });
		await vote(ADA, few, "for");
		expect(await call(EDITOR, "close", inBoard(few))).toEqual({ done: true });
		const quorum = await started({ category: "quorum" });
		await vote(ADA, quorum, "for");
		await call(EDITOR, "close", inBoard(quorum));
		await settle();
		expect((await see(ADA, few))!.result).toMatchObject({
			reason: "participation",
		});
		expect(await see(ADA, quorum)).toMatchObject({
			state: "invalid",
			result: { reason: "quorum" },
		});
		expect((await see(ADA, few))!.result).not.toHaveProperty("motionId");
	});

	it("can be secret, and then nobody learns who chose what", async () => {
		const id = await started({ mode: "secret" });
		const { ballotId } = await row(id);
		const engine = () =>
			host.as(SYSTEM, () =>
				host.access(ID).get("tingbok:ballots" as never),
			) as unknown as PluginExports["tingbok:ballots"];
		const cast = async (
			actor: ActorRef,
			who: Record<string, string>,
			option: string,
		) => {
			const { publicKey } = (await host.as(SYSTEM, () =>
				engine().get(ballotId!),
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
					ballotId: ballotId!,
					token: paper.token,
					signature: paper.signature,
					option,
				}),
			);
			await call(actor, "settle", who);
			await call(actor, "settle", who);
		};
		const token = tokenIn("cleo@x.example");
		await cast(ADA, { id }, "for");
		await cast(BEN, { id }, "abstain");
		expect((await see(ADA, id))!.turnout).toEqual({ voted: 2, voters: 3 });
		await call(ADA, "comment", { id, text: "Good" });
		await cast(NOBODY, { token }, "for");
		await settle();
		const seen = (await see(READER, id))!;
		expect(seen).toMatchObject({
			state: "accepted",
			result: { counts: { for: 2, against: 0, abstain: 1 }, byLink: 1 },
			comments: [{ name: "Ada Adler", text: "Good" }],
		});
		expect(seen).not.toHaveProperty("voters");
		expect(seen).not.toHaveProperty("linkVoters");
		const none = { blinded: ["x"] };
		expect(await call(ADA, "papers", { id, ...none })).toEqual({
			outcome: "closed",
		});
		expect(await call(STRANGER, "papers", { id, ...none })).toEqual({
			outcome: "not-a-voter",
		});
		expect(await call(ADA, "settle", { id })).toEqual({});
		expect(await call(STRANGER, "settle", { id })).toEqual({});
	});

	it("keeps comments to itself until it is over", async () => {
		const id = await started();
		const comment = (actor: ActorRef, text: string) =>
			call(actor, "comment", { id, text });
		expect(await comment(ADA, "Too much money")).toEqual({ done: true });
		expect(await comment(BEN, "Fine")).toEqual({ done: true });
		expect(await comment(BEN, "")).toEqual({ done: true });
		expect(await comment(STRANGER, "Hello")).toEqual({ done: false });
		expect(await see(ADA, id)).toMatchObject({
			comment: "Too much money",
			comments: [],
		});
		for (const actor of [BEN, READER]) {
			expect(JSON.stringify(await see(actor, id))).not.toContain("money");
		}
		await call(EDITOR, "close", inBoard(id));
		await settle();
		expect((await see(BEN, id))!.comments).toEqual([
			{ name: "Ada Adler", text: "Too much money" },
		]);
		expect(await comment(ADA, "Changed")).toEqual({ done: false });
	});

	it("is ended by whoever started it or manages the meeting type", async () => {
		const id = await started();
		expect((await see(EDITOR, id))!.mayEnd).toBe(true);
		expect((await see(ADMIN, id))!.mayEnd).toBe(true);
		await host.db(ID).update(resolution).set({ startedBy: "somebody" });
		expect((await see(EDITOR, id))!.mayEnd).toBe(false);
		for (const how of ["close", "withdraw"] as const) {
			expect(await call(EDITOR, how, inBoard(id))).toEqual({ done: false });
			expect(await call(ADMIN, how, inBoard("R-99999"))).toEqual({
				done: false,
			});
		}
		await vote(ADA, id, "for");
		mails = [];
		expect(await call(ADMIN, "withdraw", inBoard(id))).toEqual({ done: true });
		expect(await call(ADMIN, "withdraw", inBoard(id))).toEqual({ done: false });
		expect(await call(ADMIN, "close", inBoard(id))).toEqual({ done: false });
		await settle();
		const seen = (await see(READER, id))!;
		expect(seen.state).toBe("withdrawn");
		expect(seen.result).not.toHaveProperty("counts");
		expect(seen.result).not.toHaveProperty("motionId");
		expect(seen).not.toHaveProperty("voters");
		expect(mails.map(({ subject }) => subject)).toContain(
			`Withdrawn: ${id} New laptop`,
		);
	});

	it("can be withdrawn before it opened", async () => {
		const id = await draftOf(await kindOf());
		await call(EDITOR, "start", inBoard(id));
		expect(await call(EDITOR, "withdraw", inBoard(id))).toEqual({ done: true });
		mails = [];
		await settle();
		expect((await row(id)).ballotId).toBeNull();
		// Nobody is invited any more.
		expect(mails.every(({ subject }) => !/vote:/.test(subject))).toBe(true);
	});
});

describe("the list", () => {
	it("holds what somebody takes part in or may read, open votes first", async () => {
		const open = await started();
		const over = await started({}, { title: "Old" });
		await call(EDITOR, "close", inBoard(over));
		const draft = await draftOf(await kindOf());
		await settle();
		const listed = async (actor: ActorRef) => {
			const { resolutions, types, more } = await call(actor, "list");
			expect(more).toBe(false);
			return {
				rows: resolutions.map(({ id, waiting }) => [id, waiting]),
				types: types.map(({ id }) => id),
			};
		};
		expect(await listed(ADA)).toEqual({
			rows: [
				[open, true],
				[over, false],
			],
			types: [],
		});
		await vote(ADA, open, "for");
		expect((await listed(ADA)).rows[0]).toEqual([open, false]);
		expect(await listed(EDITOR)).toEqual({
			rows: [
				[open, false],
				[draft, false],
				[over, false],
			],
			types: ["board"],
		});
		expect((await listed(READER)).rows.map(([id]) => id)).toEqual([open, over]);
		expect(await listed(STRANGER)).toEqual({ rows: [], types: [] });
		expect(await listed({ kind: "token", id: "t" })).toEqual({
			rows: [],
			types: [],
		});
	});
});

describe("the minutes", () => {
	/** Accepts a resolution and answers its number. */
	const accepted = async (
		kind: Partial<KindTerms> = {},
		draft: Record<string, unknown> = {},
	) => {
		const id = await started(kind, draft);
		await vote(ADA, id, "for");
		await vote(BEN, id, "abstain");
		await voteBy(tokenIn("cleo@x.example"), "for");
		await settle();
		return id;
	};
	const count = (text: string, part: string) => text.split(part).length - 1;

	it("record a resolution once, in the next planned protocol", async () => {
		protocolOf({ date: "2027-03-01" });
		const later = protocolOf({ date: "2027-05-01" });
		const next = protocolOf({ date: "2027-04-01" });
		const id = await accepted();
		expect(await textOf(next)).toContain("## Resolutions by circulation");
		expect(await textOf(next)).toContain(`resolution: "${id}"`);
		expect(await textOf(next)).toContain(`votes: "2/0/1"`);
		expect(await textOf(next)).toContain("byLink: 1");
		expect(await textOf(next)).not.toContain("Ada");
		// Everything arrives a second time.
		const event = {
			resolutionId: (await row(id)).id,
			number: id,
			typeId: "board",
		};
		await again("started", event);
		await again("closed", { ...event, state: "accepted" });
		await again("closed", { ...event, resolutionId: "x", state: "accepted" });
		await fire("protocol.create", { typeId: "board", date: "2027-03-25" });
		expect(count(await textOf(next), `resolution: "${id}"`)).toBe(1);
		expect(await textOf(later)).toBe("");
		const other = await accepted({}, { title: "Desk" });
		expect(count(await textOf(next), "## Resolutions by circulation")).toBe(1);
		expect(await textOf(next)).toContain(`resolution: "${other}"`);
	});

	it("wait for a protocol when none is planned", async () => {
		const id = await accepted();
		const withdrawn = await started({ recordTypeId: "club" });
		await call(EDITOR, "withdraw", inBoard(withdrawn));
		await settle();
		const next = protocolOf();
		await fire("protocol.create", { typeId: "board", date: "2027-04-10" });
		expect(await textOf(next)).toContain(`resolution: "${id}"`);
		expect(await textOf(next)).not.toContain(withdrawn);
		const club = protocolOf({ typeId: "club" });
		await fire("protocol.create", { typeId: "club", date: "2027-04-10" });
		expect(await textOf(club)).toContain(`result: "withdrawn"`);
	});

	it("name who voted how only where the kind says so", async () => {
		const next = protocolOf();
		const id = await accepted({ names: true });
		expect(await textOf(next)).toContain("Ada Adler");
		const { motionId } = await row(id);
		expect((await motion(READER, motionId!))!.votes).toEqual({
			for: ["ada", "Cleo Curie"],
			against: [],
			abstain: ["Ben Brandt"],
		});
	});

	it("name nobody who did not vote, or whom the directory does not know", async () => {
		const next = protocolOf();
		const id = await started({ names: true });
		await vote(ADA, id, "for");
		await vote(BEN, id, "for");
		await host
			.db(ID)
			.update(participant)
			.set({ currentId: "P-99999" })
			.where(eq(participant.currentId, ben));
		await call(EDITOR, "close", inBoard(id));
		await settle();
		const text = await textOf(next);
		expect(text).toContain('votes: "2/0/0"');
		expect(text).toContain("Ada Adler");
		expect(text).not.toContain("Cleo Curie");
		// A withdrawn one has no votes to name.
		const withdrawn = await started({ names: true });
		await vote(ADA, withdrawn, "for");
		await call(EDITOR, "withdraw", inBoard(withdrawn));
		await settle();
		expect((await textOf(next)).split(withdrawn)[1]).not.toContain("Ada");
	});

	it("make the motion public with the protocol that records it", async () => {
		const next = protocolOf();
		const id = await accepted();
		const motionId = (await row(id)).motionId!;
		expect(await motion(READER, motionId)).toMatchObject({
			status: "accepted",
			votes: "2/0/1",
			category: "simple",
		});
		expect(await motion(STRANGER, motionId)).toBeUndefined();
		await compile(next);
		expect((await row(id)).recordedIn).toBe(next.id);
		expect(await motion(STRANGER, motionId)).toBeUndefined();
		next.status = "published";
		next.publishedAt = "2027-04-11T10:00:00Z";
		await fire("protocol.publish", { protocolId: next.id, typeId: "board" });
		expect((await motion(STRANGER, motionId))!.status).toBe("accepted");

		// A copy of the record elsewhere changes nothing.
		const copy = protocolOf();
		await compile(copy, await textOf(next));
		expect((await row(id)).recordedIn).toBe(next.id);
		// An editor takes the record out.
		await compile(next, "");
		expect((await row(id)).recordedIn).toBeNull();
		expect(await motion(STRANGER, motionId)).toBeUndefined();
	});

	it("do not count a record in an internal part, of another meeting type or of an open vote", async () => {
		const next = protocolOf();
		const id = await accepted();
		const club = protocolOf({ typeId: "club" });
		await compile(club, await textOf(next));
		expect((await row(id)).recordedIn).toBeNull();
		const internal = (await textOf(next)).replace(
			"by circulation",
			"by circulation {internal}",
		);
		await compile(next, internal);
		expect((await row(id)).recordedIn).toBeNull();
		const open = await started();
		await compile(
			next,
			[open, "x"]
				.map(
					(number) =>
						`\`\`\`circulation\n---\nresolution: ${number}\n---\n\`\`\`\n`,
				)
				.join("\n"),
		);
		expect((await row(open)).recordedIn).toBeNull();
		await fire("protocol.compiled", { protocolId: "gone", typeId: "board" });
	});

	it("record it again when the protocol is deleted", async () => {
		const first = protocolOf();
		const id = await accepted();
		const withdrawn = await started();
		await call(EDITOR, "withdraw", inBoard(withdrawn));
		await settle();
		await compile(first);
		protocols.length = 0;
		const second = protocolOf();
		await fire("protocol.delete", { protocolId: first.id, typeId: "board" });
		expect(await textOf(second)).toContain(`resolution: "${id}"`);
		expect(await textOf(second)).toContain(`resolution: "${withdrawn}"`);
		expect(await row(id)).toMatchObject({
			insertedIn: second.id,
			recordedIn: null,
		});
	});

	it("are approved by an accepted resolution about them", async () => {
		const minutes = protocolOf({
			status: "published",
			title: "January",
			date: "2027-01-10",
			publishedAt: "2027-01-11T10:00:00Z",
		});
		const old = protocolOf({
			status: "published",
			date: "2026-12-10",
			publishedAt: "2026-12-11T10:00:00Z",
		});
		approvals = {
			[minutes.id]: { state: "unapproved" },
			[old.id]: { state: "unapproved" },
		};
		const { approvable } = await call(EDITOR, "draft", { typeId: "board" });
		expect(approvable).toEqual([
			{ id: minutes.id, name: "January" },
			{ id: old.id, name: "Protocol of December 10, 2026" },
		]);
		const id = await accepted({}, { approves: minutes.id });
		expect(approvals[minutes.id]).toEqual({
			state: "circulation",
			reference: id,
		});
		expect((await see(EDITOR, id))!.approves).toEqual({
			name: "January",
			slug: minutes.slug,
		});
		expect(
			(await call(EDITOR, "draft", { typeId: "board" })).approvable,
		).toHaveLength(1);

		// Somebody approved them in the meantime.
		const second = await started({}, { approves: old.id });
		approvals[old.id] = { state: "approved" };
		await vote(ADA, second, "for");
		await call(EDITOR, "close", inBoard(second));
		await settle();
		expect(approvals[old.id]).toEqual({ state: "approved" });
	});

	it("stay unapproved when another plugin objects", async () => {
		const minutes = protocolOf({
			status: "published",
			publishedAt: "2027-01-11T10:00:00Z",
		});
		approvals = { [minutes.id]: { state: "unapproved" } };
		approve = () => {
			throw new ActionAbort(manifest.title);
		};
		const id = await accepted({}, { approves: minutes.id });
		expect(approvals[minutes.id]).toEqual({ state: "unapproved" });
		expect((await row(id)).motionId).not.toBeNull();
		// Any other failure is tried again.
		approve = () => {
			throw new Error("no database");
		};
		await expect(accepted({}, { approves: minutes.id })).rejects.toThrow(
			"no database",
		);
		approve = () => undefined;
		await settle();
	});

	it("show the head of a record in a PDF", async () => {
		const print = (block: string, attributes: object) =>
			host.hooks.run(
				"export.pdf.block" as never,
				{
					block,
					attributes,
					body: "",
					protocolId: "p",
					typeId: "board",
				} as never,
				{ inner: async () => "<p>inner</p>" } as never,
			) as Promise<unknown>;
		expect(await print("table", {})).toBe("<p>inner</p>");
		expect(await print("circulation", {})).toBe("<p>inner</p>");
		expect(await print("circulation", { resolution: "R-7" })).toBe(
			"<p><strong>R-7</strong></p><p>inner</p>",
		);
	});
});

describe("the people", () => {
	it("keep their vote and link when they are merged, and lose both when forgotten", async () => {
		const twin = await guest("Ada Twin", { email: "twin@x.example" });
		const pair = await groupOf("pair", [[twin], [cleo]]);
		const id = await started({ groupId: pair });
		await people((directory) =>
			directory.mergePeople({ fromPersonId: twin, intoPersonId: ada }),
		);
		await settle();
		expect(await vote(ADA, id, "for")).toEqual({ outcome: "counted" });
		const extra = await guest("Emil Ender", { email: "emil@x.example" });
		const second = await started({
			groupId: await groupOf("emil", [[extra], [ada]]),
		});
		const token = tokenIn("emil@x.example");
		await call(NOBODY, "comment", { token, text: "Hello" });
		await people((directory) => directory.forgetPerson(extra));
		await settle();
		expect(await voteBy(token, "for")).toEqual({ outcome: "not-a-voter" });
		await vote(ADA, second, "for");
		await call(EDITOR, "close", inBoard(second));
		await settle();
		expect((await see(READER, second))!.comments).toEqual([]);
		// Somebody the directory does not know at all still counts.
		await host
			.db(ID)
			.update(participant)
			.set({ currentId: "P-99999" })
			.where(eq(participant.currentId, ada));
		expect((await see(READER, second))!.voters!.for).toEqual([
			"Somebody who is no longer in the directory",
		]);
		// A meeting type that is gone goes by its ID.
		await host.db(ID).update(resolution).set({ typeId: "former" });
		await host
			.db(ID)
			.update(participant)
			.set({ currentId: ada })
			.where(eq(participant.currentId, "P-99999"));
		expect((await call(BEN, "list")).resolutions).toEqual([]);
		expect(
			(await call(ADA, "list")).resolutions.map(({ typeName }) => typeName),
		).toEqual(expect.arrayContaining(["former"]));
	});
});

const KEY = "tingbok:circulation/resolutions";

describe("the dataset", () => {
	it("holds what is over, by meeting type, person and age", async () => {
		await started();
		const id = await started();
		await upload(id, "x");
		await call(ADA, "comment", { id, text: "Mine" });
		await call(BEN, "comment", { id, text: "Not hers" });
		await vote(ADA, id, "for");
		await call(EDITOR, "close", inBoard(id));
		await settle();
		const list = async (query: object) =>
			(await host.datasets.list(KEY, { limit: 10, ...query })).refs.length;
		expect(await list({})).toBe(1);
		const second = await started();
		await call(EDITOR, "withdraw", inBoard(second));
		await settle();
		const first = await host.datasets.list(KEY, { limit: 1 });
		const rest = await host.datasets.list(KEY, {
			limit: 1,
			cursor: first.cursor!,
		});
		expect([...first.refs, ...rest.refs]).toHaveLength(2);
		expect(rest.cursor).toBeUndefined();
		await host
			.db(ID)
			.delete(resolution)
			.where(eq(resolution.state, "withdrawn"));
		expect(await list({ owner: { kind: "meetingType", id: "board" } })).toBe(1);
		expect(await list({ owner: { kind: "meetingType", id: "club" } })).toBe(0);
		expect(await list({ owner: { kind: "person", id: ada } })).toBe(1);
		expect(await list({ owner: { kind: "person", id: dora } })).toBe(0);
		expect(await list({ olderThan: now })).toBe(0);
		expect(await list({ olderThan: now.add({ seconds: 1 }) })).toBe(1);

		const { refs } = await host.datasets.list(KEY, { limit: 10 });
		const ids = refs.map((ref) => ref.id);
		expect([...(await host.datasets.titles(KEY, ids)).values()]).toEqual([
			`${id} New laptop`,
		]);
		const [record] = await host.as(ADMIN, () =>
			host.datasets.disclose(KEY, {
				ids,
				subject: { person: [ada] },
				locale: "en",
				timeZone: "UTC",
			}),
		);
		expect(record).toMatchObject({
			others: 2,
			data: {
				votes: "1/0/0",
				participants: [{ personId: ada, comment: "Mine", viaLink: false }],
			},
		});
		expect(record!.summary).toContain("Your comment:** Mine");
		expect(JSON.stringify(record)).not.toContain("Not hers");
	});

	it("goes with its files, but not in a dry run", async () => {
		const draft = await draftOf(await kindOf());
		await upload(draft, "offer.pdf");
		const [stored] = (await see(EDITOR, draft))!.files;
		await call(EDITOR, "start", inBoard(draft));
		await call(EDITOR, "withdraw", inBoard(draft));
		await settle();
		const { id } = await row(draft);
		const purge = (dryRun: boolean) =>
			host.datasets.purge(KEY, { ids: [id, "x"], dryRun } as never);
		expect(await purge(true)).toEqual([id]);
		expect((await download(EDITOR, stored!.id)).status).toBe(200);
		expect(await purge(false)).toEqual([id]);
		expect(await see(EDITOR, draft)).toBeUndefined();
		expect(fileKey(stored!.id)).toBe(`files/${stored!.id}`);
	});
});

it("works without the plugins it can do without", async () => {
	const scratch = await createTestHost({
		plugins: required,
		...options,
	} as never);
	try {
		expect([...scratch.failures]).toEqual([]);
		const { approvable } = (await scratch.as(EDITOR, () =>
			scratch.db(ID).transaction(async (tx) =>
				scratch.action(ID, "draft")!.def.handler({ typeId: "board" }, {
					db: tx,
					actor: EDITOR,
				} as never),
			),
		)) as Answers["draft"];
		expect(approvable).toEqual([]);
	} finally {
		await scratch.close();
	}
});
