import {
	definePlugin,
	defineServer,
	syntaxContributions,
	type MotionLintData,
	type PluginId,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterAll, describe, expect, it, vi } from "vitest";
import { indexableTree } from "../../../lib/server/indexer/project.ts";
import { agendaOf } from "../../../lib/syntax/agenda.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { withoutAtLastLookup } from "../../../../tests/helpers/protocol-race.ts";
import { issueIds } from "../../../../tests/helpers/issued-ids.ts";
import { MOTION_SEQUENCE } from "./schema.ts";
import { issueId } from "./service.ts";
import en from "./messages/en.json" with { type: "json" };
import attendanceManifest from "../attendance/manifest.ts";
import attendanceServer from "../attendance/server.ts";
import peopleManifest from "../people/manifest.ts";
import peopleServer from "../people/server.ts";
import type { CardDto, MotionDto, PlaceDto } from "./actions.ts";
import type { Category } from "./category.ts";
import type { MotionsExports } from "./types.ts";
import manifest from "./manifest.ts";
import server from "./server.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

const MOTIONS = "builtin:motions" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const PRINTER = "builtin:printer" as PluginId;
const ADMIN = { kind: "user", id: "u-admin" } as const;
const NOBODY = { kind: "anonymous" } as const;

const category = (over: Partial<Category> & { key: string }): Category => ({
	label: over.key,
	rule: {
		conditions: [
			{
				kind: "share",
				basis: "cast",
				threshold: { num: 1, den: 2, strict: true },
				abstentions: "ignore",
			},
		],
	},
	autoApply: false,
	...over,
});

const categories: Category[] = [
	category({
		key: "simple",
		label: "Simple majority",
		allowMajorityPlaceholder: true,
	}),
	category({ key: "auto", label: "Automatic", autoApply: true }),
	category({
		key: "present",
		// Stored in the shape categories had before conditions: it is read as one share condition.
		rule: {
			basis: "present",
			threshold: { num: 1, den: 2, strict: true },
			abstentions: "ignore",
		} as unknown as Category["rule"],
	}),
	category({
		key: "weighted",
		// More than half of the weight cast, the meeting's quorum presumed, the chair breaking a tie.
		rule: {
			conditions: [
				{
					kind: "share",
					basis: "cast",
					threshold: { num: 1, den: 2, strict: true },
					abstentions: "ignore",
					weighted: true,
				},
			],
			quorum: { meeting: true, presumed: true },
			tie: "chair",
		},
		autoApply: true,
	}),
];

/** Who may not vote on a motion or gets a vote, as another plugin says; set by the test that needs it. */
let eligible: (question: {
	personId: string;
	motionId?: string;
}) => { eligible: boolean } | undefined = () => undefined;
/** What the fake printer was asked to print. */
const printed: unknown[] = [];
const message = Object.assign(() => "x", { key: "x" }) as never;
const voteRights = {
	manifest: definePlugin({
		id: "example:rights",
		version: "1.0.0",
		apiVersion: "^0.0.0",
		title: message,
		description: message,
		dependencies: { required: { "builtin:attendance": "*" } },
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: ({ hooks }) => {
			hooks.resolve("builtin:attendance/voter.eligible", (question) =>
				eligible(question),
			);
		},
	}) as never,
};
const fakePrinter = {
	manifest: definePlugin({
		id: PRINTER,
		version: "0.3.0",
		apiVersion: "^0.0.0",
		title: message,
		description: message,
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: (ctx) =>
			({
				canPrint: async () => ctx.actor().id !== undefined,
				printDocument: async (input: unknown) => {
					printed.push(input);
					return "job-1";
				},
			}) as never,
	}) as never,
};

const registry = createSyntaxRegistry(
	syntaxContributions(manifest).map((contribution) => ({
		pluginId: MOTIONS,
		contribution,
	})),
);

type Block = {
	type: string;
	lang?: string;
	access: "public" | "internal";
	frontMatter?: { data?: Record<string, unknown> };
};

const protocols: TestProtocol[] = [];
/** Gives a fake protocol the tree, agenda and blocks of its text. */
function write(protocol: TestProtocol, ...lines: string[]): TestProtocol {
	const source = lines.join("\n");
	const tree = parse(source, registry.parseOptions);
	protocol.tree = indexableTree(tree, registry) as SyntaxRoot;
	protocol.agenda = agendaOf(tree).map(
		({ position, anchor, title, internal }) => ({
			position,
			anchor,
			title,
			internal,
		}),
	);
	protocol.blocks = (protocol.tree.children as unknown as Block[])
		.filter((node) => node.type === "block")
		.map((node) => ({
			lang: "motion",
			pluginId: MOTIONS,
			access: node.access,
			data: node.frontMatter?.data ?? {},
			body: "",
		}));
	protocol.internalText = source;
	return protocol;
}
function protocol(id: string, date: string, typeId = "board"): TestProtocol {
	const made: TestProtocol = {
		id,
		slug: id,
		title: `Meeting ${id}`,
		typeId,
		date,
		status: "draft",
		publicText: "",
		internalText: "",
	};
	protocols.push(made);
	return made;
}

const motion = (front: string, body = "Buy a shed") => [
	"```motion",
	"---",
	...front.split("; "),
	"---",
	body,
	"```",
	"",
];

const attendees = [
	"---",
	"attendees:",
	"  - anna",
	"  - bea",
	"  - guest: Gus",
	"---",
	"",
];

const database = await useTestDatabase();

const host: TestHost = await createTestHost({
	plugins: [
		{
			manifest: peopleManifest,
			server: peopleServer as never,
			migrations: fileURLToPath(new URL("../people/drizzle", import.meta.url)),
		},
		{
			manifest: attendanceManifest,
			server: attendanceServer as never,
			migrations: fileURLToPath(
				new URL("../attendance/drizzle", import.meta.url),
			),
		},
		voteRights,
		fakePrinter,
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
	],
	database: databaseFromEnv(database.env),
	settings: { [MOTIONS]: { categories } },
	protocols,
	protocolAccess: { edit: ["u-admin"] },
	types: [
		{ id: "board", name: "Board", shortName: "BM" },
		{ id: "club", name: "Club", shortName: "CL" },
	],
});
afterAll(() => host.close());

/** The motion IDs the texts below refer to. The compile gives IDs out, so each one is issued before its text. */
const MOTION_IDS = [
	"M-1",
	"M-9",
	"M-20",
	"M-21",
	"M-22",
	"M-30",
	"M-31",
	"M-40",
	"M-50",
	"M-51",
	"M-52",
	"M-53",
	"M-60",
	"M-61",
	"M-62",
	"M-63",
	"M-64",
	"M-65",
	"M-66",
	"M-80",
	"M-81",
	"M-82",
	"M-404",
];
await issueIds({
	admin: host.admin,
	sequence: MOTION_SEQUENCE,
	ids: MOTION_IDS,
	issue: () => host.db(MOTIONS).transaction((tx) => issueId(tx, "p-1")),
});

/** Runs an action as the host does: in a transaction of the plugin's connection. */
async function call<T = Record<string, unknown>>(
	name: string,
	input: Record<string, unknown>,
	actor: { kind: string; id?: string } = ADMIN,
	plugin: PluginId = MOTIONS,
): Promise<T> {
	const action = host.action(plugin, name)!;
	return (await host
		.db(plugin)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: actor as never }),
		)) as T;
}

/** Fires a core hook and delivers what follows from it, the plugins' own events included. */
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(MOTIONS)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}
const compile = (p: TestProtocol) =>
	fire("protocol.compiled", { protocolId: p.id, typeId: p.typeId });

/** The names of the plugin's own events so far, with their payloads. */
async function outbox(): Promise<[string, Record<string, unknown>][]> {
	// raw-sql: the plugin's own outbox, read as the migrating login.
	const rows =
		await host.admin`SELECT name, payload FROM plugin_builtin_motions._outbox ORDER BY id`;
	return rows.map((row) => [row.name, row.payload]);
}

const list = (input: Record<string, unknown> = {}, actor = ADMIN) =>
	call<{ motions: MotionDto[]; types: { id: string; undecided: number }[] }>(
		"list",
		input,
		actor,
	);
const get = (id: string, actor: { kind: string; id?: string } = ADMIN) =>
	call<{ motion?: MotionDto; places: PlaceDto[] }>("get", { id }, actor);
const card = (
	p: TestProtocol,
	attributes: Record<string, unknown>,
	actor: { kind: string; id?: string } = ADMIN,
) => call<CardDto>("card", { protocolId: p.id, attributes }, actor);

// The people the documents name.
for (const [displayName, handle, kind] of [
	["Anna", "anna", "guest"],
	["Bea", "bea", "guest"],
	["Gus", "gus", "guest"],
] as const) {
	await call("createPerson", { displayName, handle, kind }, ADMIN, PEOPLE);
}

const first = write(
	protocol("p-1", "2026-03-02"),
	...attendees,
	"## Garden",
	"",
	...motion("id: M-1; proposers: [anna, Stranger]"),
);
const second = protocol("p-2", "2026-04-06", "club");

describe("the projection", () => {
	it("creates no motion for a typed ID that was never issued", async () => {
		const unissued = protocol("p-unissued", "2026-05-01");
		write(unissued, ...motion("id: M-9999; proposers: [anna]"));
		await compile(unissued);
		expect((await get("M-9999")).motion).toBeUndefined();
		expect((await get("M-9999")).places).toEqual([]);
	});

	it("creates a draft motion at the compile and keeps it with its owning type", async () => {
		await compile(first);
		expect((await list()).motions).toMatchObject([
			{
				id: "M-1",
				typeId: "board",
				draft: true,
				createdOn: "2026-03-02",
				proposers: [
					{ written: "anna", person: { name: "Anna" } },
					{ written: "Stranger" },
				],
				appearances: 1,
			},
		]);

		// A later protocol of another type decides it; the owning type stays.
		write(
			second,
			"## Old business",
			"",
			...motion("id: M-1; status: accepted", ""),
			"See [[M-1]].",
		);
		await compile(second);
		expect(
			(await list({ typeId: "board", status: "accepted" })).motions,
		).toMatchObject([
			{
				id: "M-1",
				typeId: "board",
				status: "accepted",
				appearances: 2,
				body: "Buy a shed",
			},
		]);
		expect((await list({ status: "undecided" })).motions).toEqual([]);
		const names = (await outbox()).map(([name]) => name);
		expect(names).toContain("builtin:motions/motion.decided");

		const { places } = await get("M-1");
		expect(
			places.map((place) => [place.protocolId, place.kind, place.status]),
		).toEqual([
			["p-1", "occurrence", undefined],
			["p-2", "occurrence", "accepted"],
			["p-2", "reference", undefined],
		]);
	});

	it("follows publishing, a new date and deletion", async () => {
		first.status = "published";
		await fire("protocol.publish", { protocolId: "p-1", typeId: "board" });
		expect((await get("M-1")).motion).toMatchObject({ draft: false });
		expect((await get("M-1")).places[0]).toMatchObject({
			draft: false,
			sheet: false,
		});
		first.status = "draft";
		await fire("protocol.unpublish", { protocolId: "p-1", typeId: "board" });
		expect((await get("M-1")).motion).toMatchObject({ draft: true });
		await fire("protocol.update-meta", { protocolId: "p-1", typeId: "board" });
		await fire("protocol.update-meta", {
			protocolId: "nowhere",
			typeId: "board",
		});

		await fire("protocol.delete", { protocolId: "p-2", typeId: "club" });
		expect((await get("M-1")).motion).toMatchObject({ appearances: 1 });
		const gone = write(
			protocol("p-3", "2026-05-04"),
			"## X",
			"",
			...motion("id: M-9"),
		);
		await compile(gone);
		write(gone, "## X");
		await compile(gone);
		expect((await get("M-9")).motion).toBeUndefined();
		expect(await outbox()).toContainEqual([
			"builtin:motions/motion.deleted",
			{ motionId: "M-9" },
		]);
		// A protocol that is gone is compiled away.
		await compile({ ...gone, id: "p-never" });
	});

	it("gives out numbers for motion blocks only", async () => {
		const assign = host.identityAssign(MOTIONS)!;
		await expect(
			assign({ namespace: "M", protocolId: "p-1" } as never),
		).resolves.toMatch(/^M-\d+$/);
		await expect(
			assign({ namespace: "T", protocolId: "p-1" } as never),
		).resolves.toBeUndefined();
	});

	it("shows nothing to a reader of nothing", async () => {
		expect((await list({}, NOBODY as never)).motions).toEqual([]);
		await expect(get("M-1", NOBODY)).resolves.toMatchObject({ places: [] });
		await expect(card(first, { id: "M-1" }, NOBODY)).resolves.toMatchObject({
			locked: true,
			proposers: [],
		});
	});
});

describe("categories and outcomes", () => {
	const third = write(
		protocol("p-4", "2026-06-01"),
		...attendees,
		"## Money",
		"",
		...motion("id: M-20; votes: 2/1/0; category: auto"),
		...motion("id: M-21; votes: 2/0/0; category: simple"),
		...motion("id: M-22; votes: M/0/1"),
		...motion("votes: {for: [anna, gus], against: [bea]}; category: present"),
	);

	it("proposes an outcome on the card, without the guests' votes", async () => {
		await expect(
			card(third, { id: "M-21", votes: "2/0/0", category: "simple" }),
		).resolves.toMatchObject({
			category: { key: "simple", label: "Simple majority", isDefault: false },
			outcome: { status: "accepted", yes: 2 },
			printable: true,
			locked: false,
			majorityPlaceholder: false,
		});
		await expect(
			card(third, {
				votes: { for: ["anna", "gus"], against: ["bea"] },
				category: "present",
			}),
		).resolves.toMatchObject({
			tally: { for: 0, against: 0, abstain: 0 },
		});
	});

	it("takes the type's default category, and recomputes when it changes", async () => {
		await compile(third);
		expect((await get("M-22")).motion?.category).toBeUndefined();
		await expect(
			call("saveTypeSettings", {
				typeId: "board",
				defaultCategory: "nope",
				allowMajorityPlaceholder: true,
				proposerGroup: "",
			}),
		).resolves.toEqual({ unknownCategory: true });
		await expect(
			call("saveTypeSettings", {
				typeId: "board",
				defaultCategory: "simple",
				allowMajorityPlaceholder: true,
				proposerGroup: "",
			}),
		).resolves.toEqual({ unknownCategory: false });
		await host.deliverEvents();
		expect((await get("M-22")).motion?.category).toEqual({
			key: "simple",
			label: "Simple majority",
			isDefault: true,
		});
		expect(
			(await list({ category: "simple" })).motions.map((found) => found.id),
		).toEqual(["M-22", "M-21", "M-1"]);
		await expect(
			call("typeSettings", { typeId: "board" }),
		).resolves.toMatchObject({
			people: true,
			defaultCategory: "simple",
			allowMajorityPlaceholder: true,
		});
		await expect(
			card(third, { id: "M-22", votes: "M/0/1" }),
		).resolves.toMatchObject({
			majorityPlaceholder: true,
			outcome: { status: "accepted" },
		});
	});

	it("writes the outcome of an automatic category before the compile, once", async () => {
		await fire("protocol.before-compile", {
			protocolId: "p-4",
			typeId: "board",
		});
		const statuses = () => third.blocks!.map((block) => block.data.status);
		expect(statuses()).toEqual(["accepted", undefined, undefined, undefined]);
		await fire("protocol.before-compile", {
			protocolId: "p-4",
			typeId: "board",
		});
		expect(statuses()).toEqual(["accepted", undefined, undefined, undefined]);
		await fire("protocol.before-compile", {
			protocolId: "p-never",
			typeId: "board",
		});
	});

	it("applies a proposed outcome on request, and records a vote", async () => {
		await expect(
			call("apply", { protocolId: "p-4", id: "M-21" }),
		).resolves.toEqual({ changed: true });
		expect(third.blocks![1]!.data.status).toBe("accepted");
		await expect(
			call("apply", { protocolId: "p-4", id: "M-21" }),
		).resolves.toEqual({ changed: false });

		const person = await call<{ personId: string }[]>(
			"listPeople",
			{ query: "bea" },
			ADMIN,
			PEOPLE,
		);
		await call("record", {
			protocolId: "p-4",
			id: "M-22",
			votes: "3/0/0",
			status: "declined",
			proposers: [`person:${person[0]!.personId}`, "Stranger"],
		});
		expect(third.blocks![2]!.data).toMatchObject({
			votes: "3/0/0",
			status: "declined",
			proposers: ["bea", "Stranger"],
		});
		await call("record", {
			protocolId: "p-4",
			id: "M-22",
			status: "open",
			proposers: [],
		});
		expect(third.blocks![2]!.data).toEqual({ id: "M-22", votes: "3/0/0" });
		await expect(
			call("record", { protocolId: "p-4", id: "M-404" }),
		).resolves.toEqual({ changed: false });
		await expect(
			call("record", {
				protocolId: "p-4",
				id: "M-22",
				proposers: ["person:P-404"],
			}),
		).rejects.toThrow("error_person");
	});

	it("guards a category that is a type's default", async () => {
		const stored = await call<{ categories: Category[] }>("categories", {});
		expect(stored.categories.map((entry) => entry.key)).toEqual([
			"simple",
			"auto",
			"present",
			"weighted",
		]);
		await expect(
			call("saveCategories", { categories: categories.slice(1) }),
		).resolves.toEqual({
			inUse: [{ key: "simple", types: ["Board"] }],
		});
		await expect(
			call("saveCategories", { categories: categories.slice(0, 2) }),
		).resolves.toEqual({ inUse: [] });
		await expect(call("saveCategories", { categories })).resolves.toEqual({
			inUse: [],
		});
	});

	it("prints a motion's sheet through the printer", async () => {
		await expect(call("printable", {})).resolves.toEqual({ printable: true });
		await expect(
			call("print", { protocolId: "p-4", id: "M-21" }),
		).resolves.toEqual({ queued: true });
		expect(printed).toEqual([
			{ source: { protocolId: "p-4", blockRef: "M-21" } },
		]);
	});
});

describe("the lint and the mentions", () => {
	const lint = (protocolId: string) =>
		host.hooks.run(
			"lint.occurrences" as never,
			{ protocolId, actor: ADMIN } as never,
		) as unknown as Promise<
			{
				namespace: string;
				occurrences: { id: string }[];
				data?: MotionLintData;
			}[]
		>;

	it("gives the rules the categories, the type's settings, the people and what motions inherit", async () => {
		const later = protocol("p-5", "2026-07-06");
		write(later, ...attendees);
		const answers = await lint("p-5");
		const own = answers.find((answer) => answer.namespace === "M")!;
		expect(own.occurrences.map((entry) => entry.id)).toEqual(
			expect.arrayContaining(["M-1", "M-20"]),
		);
		expect(own.data).toMatchObject({
			categories: expect.arrayContaining([
				{
					key: "present",
					majorityPlaceholder: false,
					present: true,
					members: false,
					castingVote: false,
					weighted: false,
				},
			]),
			type: {
				defaultCategory: "simple",
				majorityPlaceholder: true,
				proposerGroup: false,
			},
			available: { present: true, members: false },
			people: expect.arrayContaining([
				expect.objectContaining({ handle: "anna", inProposerGroup: false }),
			]),
			inheritedCategories: expect.objectContaining({ "M-20": "auto" }),
		});
		const unknown = await lint("p-never");
		expect(
			unknown.find((answer) => answer.namespace === "M")!.data,
		).toBeUndefined();
	});

	it("resolves @names of proposers to people", async () => {
		const resolve = (name: string, field: string) =>
			host.hooks.run(
				"mention.resolve" as never,
				{ name, field, protocolId: "p-1" } as never,
			) as unknown as Promise<{ pluginId: string; label: string }[]>;
		const own = async (name: string, field: string) =>
			(await resolve(name, field)).filter(
				(claim) => claim.pluginId === MOTIONS,
			);
		await expect(own("anna", "proposers")).resolves.toMatchObject([
			{ label: "Anna", kind: "person" },
		]);
		await expect(own("nobody", "proposers")).resolves.toEqual([]);
		await expect(own("anna", "assignees")).resolves.toEqual([]);
	});
});

describe("the exports", () => {
	const sheet = write(
		protocol("p-6", "2026-08-03"),
		"## Vote",
		"",
		...motion(
			"id: M-30; status: accepted; votes: 2/0/0; proposers: [anna]",
			"Paint & glue\n\nSecond",
		),
		...motion("id: M-31"),
	);

	it("heads a motion in a PDF with its status, votes and proposers", async () => {
		const html = (await host.hooks.run(
			"export.pdf.block" as never,
			{
				protocolId: "p-6",
				typeId: "board",
				block: "decision",
				attributes: { id: "M-30", status: "accepted", proposers: ["anna"] },
				body: "x",
				version: "public",
			} as never,
			{ inner: async () => "<p>x</p>" } as never,
		)) as unknown as string;
		expect(html).toContain("<strong>M-30</strong>");
		expect(html).toContain("proposed_by");
		expect(html.endsWith("<p>x</p>")).toBe(true);
		const other = await host.hooks.run(
			"export.pdf.block" as never,
			{
				protocolId: "p-6",
				typeId: "board",
				block: "todo",
				attributes: {},
				body: "",
				version: "public",
			} as never,
			{ inner: async () => "<p>todo</p>" } as never,
		);
		expect(other).toBe("<p>todo</p>");
	});

	it("stores one sheet per decided motion at publish", async () => {
		const extras = async () =>
			(
				(await host.hooks.run(
					"export.publish.extra" as never,
					{ protocolId: "p-6", typeId: "board" } as never,
				)) as unknown as {
					extras?: { kind: string; filename: string; html: string }[];
				}
			).extras;
		const found = await extras();
		expect(found).toMatchObject([
			{ kind: "builtin:motions/decision:M-30", filename: "decision-M-30.pdf" },
		]);
		expect(found![0]!.html).toContain("<p>Paint &#38; glue</p><p>Second</p>");
		write(sheet, "## Vote");
		await expect(extras()).resolves.toBeUndefined();
	});

	it("serves a stored sheet through its route", async () => {
		sheet.storedExports = { "builtin:motions/decision:M-30": "%PDF" };
		const [route] = host.surfaces(MOTIONS).routes;
		const run = (id: string) =>
			route!.route.handler(
				undefined as never,
				{
					db: host.db(MOTIONS),
					actor: ADMIN,
					params: { protocolId: "p-6", id },
					headers: new Headers(),
				} as never,
			) as Promise<Response>;
		const found = await run("M-30");
		expect(found.headers.get("content-disposition")).toContain("p-6.pdf");
		await expect(found.text()).resolves.toBe("%PDF");
		expect((await run("M-31")).status).toBe(404);
	});

	it("tells another plugin where a motion was decided and lists a type's motions without text", async () => {
		const earlier = write(
			protocol("p-60", "2028-01-03"),
			"## Votes",
			"",
			...motion("id: M-60"),
			...motion("id: M-61; status: accepted"),
		);
		const later = write(
			protocol("p-61", "2028-02-07"),
			"## Votes",
			"",
			...motion("id: M-60; status: accepted"),
			...motion("id: M-61; status: accepted"),
		);
		const club = write(
			protocol("p-62", "2028-01-10", "club"),
			...motion("id: M-62"),
		);
		// A decision in an unpublished protocol does not count until that protocol is published.
		const draft = write(
			protocol("p-63", "2028-03-06"),
			...motion("id: M-60; status: declined"),
		);
		for (const made of [earlier, later]) made.status = "published";
		for (const made of [earlier, later, club, draft]) await compile(made);
		const api = host.exportsOf(MOTIONS) as MotionsExports;
		await expect(api.decisionOf("M-60")).resolves.toEqual({
			status: "accepted",
			protocolId: "p-61",
			date: "2028-02-07",
		});
		draft.status = "published";
		await fire("protocol.publish", { protocolId: "p-63", typeId: "board" });
		await expect(api.decisionOf("M-60")).resolves.toEqual({
			status: "declined",
			protocolId: "p-63",
			date: "2028-03-06",
		});
		expect(await outbox()).toContainEqual([
			"builtin:motions/motion.changed",
			{ motionIds: ["M-60"] },
		]);
		// Repeating the status in a later protocol does not move the decision.
		await expect(api.decisionOf("M-61")).resolves.toEqual({
			status: "accepted",
			protocolId: "p-60",
			date: "2028-01-03",
		});
		await expect(api.decisionOf("M-62")).resolves.toEqual({});
		// A protocol deleted while its motion is read is left out of the places.
		expect((await get("M-62")).places).toHaveLength(1);
		expect(
			(await withoutAtLastLookup(protocols, "p-62", () => get("M-62"))).places,
		).toEqual([]);
		await expect(api.decisionOf("M-9999")).resolves.toBeUndefined();
		await expect(
			api.motionsOfType({ typeId: "board", from: "2028-01-01" }),
		).resolves.toEqual([
			{ motionId: "M-60", createdOn: "2028-01-03" },
			{ motionId: "M-61", createdOn: "2028-01-03" },
		]);
		await expect(
			api.motionsOfType({ typeId: "board", from: "2028-01-04" }),
		).resolves.toEqual([]);
		// A caller learns nothing about a type or a motion they may not read.
		await expect(
			api.motionsOfType({ typeId: "hidden", from: "2028-01-01" }),
		).resolves.toEqual([]);
		await expect(
			host.as(NOBODY, () => api.decisionOf("M-60")),
		).resolves.toBeUndefined();
	});
});

describe("what a plugin that runs votes reads and writes", () => {
	it("lists the numbered motions of the public text, with what decides how they are voted on", async () => {
		const api = host.exportsOf(MOTIONS) as MotionsExports;
		const earlier = write(
			protocol("p-80", "2029-01-08"),
			...motion("id: M-80; category: weighted", "Raise the fee"),
		);
		await compile(earlier);
		const voting = write(
			protocol("p-81", "2029-02-05"),
			"## Votes",
			"",
			...motion("id: M-80", ""),
			...motion("id: M-81; status: accepted; votes: 3/1/0; category: simple"),
			...motion("id: M-81; category: weighted", "Named twice"),
			...motion("id: M-9999", "Never issued"),
			...motion("tags: [new]", "No number yet"),
			...motion("id: M-82; category: gone", "Unknown category"),
		);
		await expect(api.motionsIn(voting.id)).resolves.toEqual([
			{ motionId: "M-80", body: "", voted: false, weighted: true },
			{
				motionId: "M-81",
				body: "Buy a shed",
				status: "accepted",
				voted: true,
				weighted: false,
			},
			{
				motionId: "M-82",
				body: "Unknown category",
				voted: false,
				weighted: false,
			},
		]);
		await expect(api.motionsIn("p-none")).resolves.toEqual([]);
	});

	it("replaces everything an earlier vote left in the block, and says when there is no block", async () => {
		const api = host.exportsOf(MOTIONS) as MotionsExports;
		const voting = write(
			protocol("p-82", "2029-03-05"),
			...motion(
				"id: M-80; tags: [fee]; votes: 2/2/0; casting: for; time: 18:00; weightedVotes: 5/5/0",
			),
			...motion("id: M-82; votes: 1/0/0"),
		);
		const named = { for: ["anna"], against: ["bea"], abstain: [] };
		await expect(
			api.recordVote({
				protocolId: voting.id,
				motionId: "M-80",
				votes: named,
			}),
		).resolves.toEqual({ found: true });
		expect(voting.blocks!.map((block) => block.data)).toEqual([
			{ id: "M-80", tags: ["fee"], votes: named },
			{ id: "M-82", votes: "1/0/0" },
		]);
		await api.recordVote({
			protocolId: voting.id,
			motionId: "M-80",
			votes: "4/1/0",
			weightedVotes: "40/10/0",
			time: "19:15",
		});
		expect(voting.blocks![0]!.data).toEqual({
			id: "M-80",
			tags: ["fee"],
			votes: "4/1/0",
			weightedVotes: "40/10/0",
			time: "19:15",
		});
		await expect(
			api.recordVote({
				protocolId: voting.id,
				motionId: "M-81",
				votes: "1/0/0",
			}),
		).resolves.toEqual({ found: false });
	});
});

/** Sets global settings of the plugin, as the settings store would. */
const setGlobal = (patch: Record<string, unknown>) =>
	host.settingsOf(MOTIONS)!.global.set(patch as never, {} as never);

describe("after a meeting type's settings change elsewhere", () => {
	it("recomputes the motions under its default category, and ignores other plugins", async () => {
		await host
			.settingsOf(MOTIONS)!
			.type("board")
			.set({ defaultCategory: "auto" } as never, {} as never);
		await fire("settings.changed", {
			pluginId: PEOPLE,
			scope: "meetingType",
			scopeId: "board",
		});
		await fire("settings.changed", {
			pluginId: MOTIONS,
			scope: "meetingType",
			scopeId: "board",
		});
		expect(
			(await list({ category: "auto" })).motions.map((found) => found.id),
		).toContain("M-22");
	});
});

describe("the list across meeting types", () => {
	it("filters by a proposer's name and orders the types", async () => {
		const other = write(
			protocol("p-10", "2026-09-07", "club"),
			"## Club",
			"",
			...motion("id: M-40; proposers: [Stranger]"),
		);
		await compile(other);
		expect((await list()).types.map((type) => type.id)).toEqual([
			"board",
			"club",
		]);
		const ids = async (proposer: string) =>
			(await list({ proposer })).motions.map((found) => found.id);
		await expect(ids("@ANN")).resolves.toContain("M-1");
		await expect(ids("strang")).resolves.toContain("M-40");
		await expect(ids("nobody")).resolves.toEqual([]);
	});

	it("leaves out a place whose protocol is gone", async () => {
		const gone = protocols.findIndex((found) => found.id === "p-10");
		const [removed] = protocols.splice(gone, 1);
		try {
			await expect(get("M-40")).resolves.toMatchObject({ places: [] });
		} finally {
			protocols.push(removed!);
		}
	});
});

describe("writing with less to go on", () => {
	const later = write(
		protocol("p-11", "2026-10-05"),
		...attendees,
		"## Later",
		"",
		...motion("id: M-20; votes: 2/0/0"),
	);

	it("records the votes alone, and writes a person without a handle by name", async () => {
		await expect(
			call("record", { protocolId: "p-11", id: "M-20", votes: "1/0/0" }),
		).resolves.toEqual({ changed: true });
		expect(later.blocks![0]!.data).toEqual({ id: "M-20", votes: "1/0/0" });

		const made = await call<{ value: { personId: string } }>(
			"createPerson",
			{ displayName: "Cy Contact", kind: "contact" },
			ADMIN,
			PEOPLE,
		);
		await host.admin`UPDATE plugin_builtin_people.person SET handle = NULL WHERE id = ${made.value.personId}`;
		await call("record", {
			protocolId: "p-11",
			id: "M-20",
			proposers: [`person:${made.value.personId}`],
		});
		expect(later.blocks![0]!.data.proposers).toEqual(["Cy Contact"]);
	});

	it("judges a vote by the category an earlier protocol gave", async () => {
		await expect(
			call("apply", { protocolId: "p-11", id: "M-20" }),
		).resolves.toEqual({ changed: true });
		expect(later.blocks![0]!.data.status).toBe("accepted");
		await expect(
			call("apply", { protocolId: "p-never", id: "M-20" }),
		).resolves.toEqual({ changed: false });
	});

	it("writes nothing while there are no categories", async () => {
		await setGlobal({ categories: [] });
		try {
			await expect(
				call("apply", { protocolId: "p-11", id: "M-20" }),
			).resolves.toEqual({ changed: false });
			await fire("protocol.before-compile", {
				protocolId: "p-11",
				typeId: "board",
			});
		} finally {
			await setGlobal({ categories });
		}
	});
});

describe("the group that may propose", () => {
	it("marks its members for the lint and narrows the picker", async () => {
		const found = await call<{ personId: string }[]>(
			"listPeople",
			{ query: "anna" },
			ADMIN,
			PEOPLE,
		);
		const made = await call<{ value: { groupId: string } }>(
			"createGroup",
			{ handle: "exec", displayName: "Executive" },
			ADMIN,
			PEOPLE,
		);
		const group = made.value;
		await call(
			"setGroupMembers",
			{
				groupId: group.groupId,
				members: [{ personId: found[0]!.personId }],
			},
			ADMIN,
			PEOPLE,
		);
		await call("saveTypeSettings", {
			typeId: "board",
			defaultCategory: "simple",
			allowMajorityPlaceholder: true,
			proposerGroup: group.groupId,
		});
		await expect(
			call("typeSettings", { typeId: "board" }),
		).resolves.toMatchObject({ proposerGroup: { groupId: group.groupId } });
		const answers = (await host.hooks.run(
			"lint.occurrences" as never,
			{ protocolId: "p-11", actor: ADMIN } as never,
		)) as unknown as { namespace: string; data?: MotionLintData }[];
		const { data } = answers.find((answer) => answer.namespace === "M")!;
		expect(data!.type.proposerGroup).toBe(true);
		expect(data!.people).toContainEqual(
			expect.objectContaining({ handle: "anna", inProposerGroup: true }),
		);
		await expect(
			card(
				protocols.find((p) => p.id === "p-11")!,
				{ id: "M-20" },
			),
		).resolves.toMatchObject({ proposerGroup: group.groupId });
	});
});

describe("the views of motions where a protocol is read", () => {
	const views = (
		protocolId: string,
		blocks: Record<string, unknown>[],
		reader: ActorRef,
		lang = "motion",
	) =>
		host
			.surfaces(MOTIONS)
			.views.find((view) => view.lang === lang)!
			.load(
				{
					protocolId,
					version: "public",
					blocks: blocks.map((attributes) => ({ attributes, body: "" })),
				},
				reader,
			);

	it("have the status, votes, category and proposers of each block", async () => {
		const blocks = [
			{
				id: "M-1",
				status: "accepted",
				votes: "2/1/0",
				category: "simple",
				proposers: ["anna", "Stranger"],
			},
			{ weightedVotes: "3/1/0" },
		];
		for (const lang of ["motion", "decision"]) {
			await expect(views("p-1", blocks, ADMIN, lang)).resolves.toMatchObject([
				{
					id: "M-1",
					linked: true,
					status: "accepted",
					votes: "2/1/0",
					category: { key: "simple", label: "Simple majority" },
					proposers: [
						{ written: "anna", person: { name: "Anna" } },
						{ written: "Stranger" },
					],
				},
				{ weightedVotes: "3/1/0", proposers: [] },
			]);
		}
		// A motion without a number has no page to link.
		const [, unnumbered] = await views("p-1", blocks, ADMIN);
		expect(unnumbered).not.toHaveProperty("linked");
	});

	it("tell nothing about a protocol the reader may not see", async () => {
		await expect(
			views("p-1", [{ id: "M-1", status: "accepted" }], NOBODY),
		).resolves.toEqual([{ proposers: [] }]);
	});
});

describe("sheets of a motion carried on", () => {
	const carried = write(
		protocol("p-12", "2026-11-02"),
		"## Carried",
		"",
		...motion("id: M-30", ""),
	);
	const head = async (
		protocolId: string,
		attributes: Record<string, unknown>,
	) =>
		(await host.hooks.run(
			"export.pdf.block" as never,
			{
				protocolId,
				typeId: "board",
				block: "motion",
				attributes,
				body: "",
				version: "public",
			} as never,
			{ inner: async () => "" } as never,
		)) as unknown as string;
	const extras = async () =>
		(
			(await host.hooks.run(
				"export.publish.extra" as never,
				{ protocolId: "p-12", typeId: "board" } as never,
			)) as unknown as { extras?: { kind: string; html: string }[] }
		).extras;

	it("takes status and votes from the earlier protocol of the type", async () => {
		const decided = write(
			protocols.find((found) => found.id === "p-6")!,
			"## Vote",
			"",
			...motion("id: M-30; status: accepted; votes: 2/0/0"),
		);
		await compile(decided);
		await compile(carried);
		const html = await head("p-12", { id: "M-30", category: "retired" });
		expect(html).toContain("status_accepted");
		expect(html).toContain("retired");
		const found = await extras();
		expect(found).toMatchObject([{ kind: "builtin:motions/decision:M-30" }]);
	});

	it("heads a motion it knows nothing more about", async () => {
		await expect(
			head("p-12", { proposers: ["Stranger"] }),
		).resolves.not.toContain("<strong>");
		await expect(head("p-never", { id: "M-30" })).resolves.toContain(
			"status_undecided",
		);
	});

	it("stores none while the instance switches them off", async () => {
		await setGlobal({ storeDecisionSheets: false });
		try {
			await expect(extras()).resolves.toBeUndefined();
		} finally {
			await setGlobal({ storeDecisionSheets: true });
		}
	});
});

describe("a motion with little around it", () => {
	const plain = write(
		protocol("p-13", "2027-01-04", "lost"),
		...motion("id: M-50; status: accepted", ""),
	);
	const open = write(
		protocol("p-14", "2027-01-05", "club"),
		...motion("id: M-51; status: declined", ""),
		...motion("id: M-52"),
	);

	it("stands outside any agenda item, in a protocol without a title", async () => {
		plain.title = undefined as never;
		await compile(plain);
		// The type the motion belongs to is gone once no protocol has it.
		plain.typeId = "board";
		const { motion: found, places } = await get("M-50");
		expect(found!.typeName).toBe("");
		expect(places[0]).toMatchObject({ title: "p-13" });
		expect(places[0]).not.toHaveProperty("agendaTitle");
		expect(places[0]).not.toHaveProperty("agendaAnchor");
		await expect(
			card(plain, { id: "M-50", status: "accepted" }),
		).resolves.toMatchObject({ status: "accepted" });
	});

	it("is listed as undecided and told apart by the lint", async () => {
		await compile(open);
		expect(
			(await list({ status: "undecided" })).motions.map((found) => found.id),
		).toContain("M-52");
		const later = write(protocol("p-15", "2027-02-01"), "## Later");
		const answers = (await host.hooks.run(
			"lint.occurrences" as never,
			{ protocolId: later.id, actor: ADMIN } as never,
		)) as unknown as {
			namespace: string;
			occurrences: { id: string; status?: string }[];
		}[];
		const { occurrences } = answers.find((entry) => entry.namespace === "M")!;
		expect(occurrences).toContainEqual(
			expect.objectContaining({ id: "M-51", status: "declined" }),
		);
	});

	it("has a sheet without a category where the type has no default", async () => {
		await expect(
			call("typeSettings", { typeId: "club" }),
		).resolves.not.toHaveProperty("defaultCategory");
		await expect(
			call("saveTypeSettings", {
				typeId: "club",
				defaultCategory: "",
				allowMajorityPlaceholder: false,
				proposerGroup: "",
			}),
		).resolves.toEqual({ unknownCategory: false });
		const html = (await host.hooks.run(
			"export.pdf.block" as never,
			{
				protocolId: "p-14",
				typeId: "club",
				block: "motion",
				attributes: { id: "M-51", status: "declined" },
				body: "",
				version: "public",
			} as never,
			{ inner: async () => "" } as never,
		)) as unknown as string;
		expect(html).toContain(
			"<strong>M-51</strong> plugin_builtin_motions_status_declined</p>",
		);
		const { extras } = (await host.hooks.run(
			"export.publish.extra" as never,
			{ protocolId: "p-14", typeId: "club" } as never,
		)) as unknown as { extras: { kind: string }[] };
		expect(extras.map((entry) => entry.kind)).toEqual([
			"builtin:motions/decision:M-51",
		]);
	});

	it("counts the members present and expected, when attendance knows them", async () => {
		// A member of the registry is someone with an account; the expected group counts only those.
		await host.admin`UPDATE plugin_builtin_people.person SET kind = 'member', user_id = 'u-cy' WHERE display_name = 'Cy Contact'`;
		const [cy] = await call<{ personId: string }[]>(
			"listPeople",
			{ query: "Cy Contact" },
			ADMIN,
			PEOPLE,
		);
		const groups = await call<{ groupId: string }[]>(
			"listGroups",
			{},
			ADMIN,
			PEOPLE,
		);
		await host
			.settingsOf("builtin:attendance" as PluginId)!
			.type("board")
			.set({ expectedGroup: groups[0]!.groupId } as never, {} as never);
		await call(
			"setGroupMembers",
			{ groupId: groups[0]!.groupId, members: [{ personId: cy!.personId }] },
			ADMIN,
			PEOPLE,
		);
		const meeting = write(
			protocol("p-16", "2027-03-01"),
			...attendees,
			"## Money",
			"",
			...motion("id: M-53; votes: 2/0/0; category: present"),
		);
		await fire("protocol.compiled", {
			protocolId: meeting.id,
			typeId: "board",
		});
		const found = await card(meeting, {
			id: "M-53",
			votes: "2/0/0",
			category: "present",
		});
		expect(found.outcome).toBeDefined();
	});
});

describe("weights, proxies and the time of a vote", () => {
	// The club's members: Dan with three votes, Eve, and Fay, whom Eve represents until she leaves at 19:30.
	const setUp = async () => {
		const ids: Record<string, string> = {};
		for (const handle of ["dan", "eve", "fay"]) {
			await call(
				"createPerson",
				{ displayName: handle.toUpperCase(), handle, kind: "guest" },
				ADMIN,
				PEOPLE,
			);
			// raw-sql: a member needs an account, which the test host has no action for.
			await host.admin`UPDATE plugin_builtin_people.person SET kind = 'member', user_id = ${`u-${handle}`} WHERE handle = ${handle}`;
			const [found] = await call<{ personId: string }[]>(
				"listPeople",
				{ query: handle },
				ADMIN,
				PEOPLE,
			);
			ids[handle] = found!.personId;
		}
		await call(
			"createGroup",
			{ handle: "club-members", displayName: "Club members" },
			ADMIN,
			PEOPLE,
		);
		const groups = await call<{ groupId: string; handle: string }[]>(
			"listGroups",
			{},
			ADMIN,
			PEOPLE,
		);
		const groupId = groups.find(
			(group) => group.handle === "club-members",
		)!.groupId;
		await call(
			"setGroupMembers",
			{
				groupId,
				members: [
					{ personId: ids.dan, weight: 3 },
					{ personId: ids.eve },
					{ personId: ids.fay },
				],
			},
			ADMIN,
			PEOPLE,
		);
		await host
			.settingsOf("builtin:attendance" as PluginId)!
			.type("club")
			.set(
				{ expectedGroup: groupId, quorum: { min: 2 } } as never,
				{} as never,
			);
	};

	const club = protocol("p-17", "2026-12-23", "club");
	const text = (...motions: string[][]) =>
		write(
			club,
			"---",
			"attendees:",
			"  - dan",
			'  - { person: eve, until: "19:30", proxyFor: [fay] }',
			"---",
			"",
			...motions.flat(),
		);

	it("sums named votes by weight at the time of the vote, and proposes below a presumed quorum without applying", async () => {
		await setUp();
		const meeting = text(
			motion(
				'id: M-63; votes: { for: [dan], against: [eve] }; time: "19:00"; category: weighted',
			),
			motion(
				'id: M-64; votes: 1/0/0; weightedVotes: 3/0/0; time: "20:00"; category: weighted',
			),
		);
		await compile(meeting);
		// The lint hears which votes fell below the quorum, from the text the reader may read.
		const lintData = async (protocolId: string, actor: object) => {
			const answers = (await host.hooks.run(
				"lint.occurrences" as never,
				{ protocolId, actor } as never,
			)) as unknown as { namespace: string; data?: MotionLintData }[];
			return answers.find((answer) => answer.namespace === "M")!.data!;
		};
		for (const actor of [ADMIN, { kind: "system" }]) {
			const found = await lintData("p-17", actor);
			expect(found.belowQuorum).toEqual(["M-64"]);
			expect(found.categories).toContainEqual(
				expect.objectContaining({
					key: "weighted",
					castingVote: true,
					weighted: true,
				}),
			);
		}
		const empty = protocol("p-18", "2026-12-22", "club");
		expect(await lintData(empty.id, ADMIN)).not.toHaveProperty("belowQuorum");
		await expect(
			call("apply", { protocolId: empty.id, id: "M-63" }),
		).resolves.toEqual({ changed: false });
		// Nothing recorded and no category: the card judges nothing.
		const bare = await card(empty, { id: "M-63", votes: "1/0/0" });
		expect(bare).not.toHaveProperty("category");
		expect(bare).not.toHaveProperty("weighted");
		expect(bare).not.toHaveProperty("outcome");
		// At 19:00 Eve votes for Fay too: two heads against one, but three votes by weight against two.
		const early = await card(meeting, {
			id: "M-63",
			votes: { for: ["dan"], against: ["eve"] },
			time: "19:00",
			category: "weighted",
		});
		expect(early).toMatchObject({
			tally: { for: 1, against: 2, abstain: 0 },
			weightedTally: { for: 3, against: 2, abstain: 0 },
			outcome: { status: "accepted", yes: 1, weightedYes: 3 },
			time: "19:00",
			weighted: true,
			castingVote: true,
		});
		expect(early.outcome).not.toHaveProperty("belowQuorum");
		// At 20:00 only Dan is left: below the quorum of two, which the category presumes.
		const late = await card(meeting, {
			id: "M-64",
			votes: "1/0/0",
			weightedVotes: "3/0/0",
			time: "20:00",
			category: "weighted",
		});
		expect(late).toMatchObject({
			weightedVotes: "3/0/0",
			outcome: { status: "accepted", belowQuorum: true },
		});
		await fire("protocol.before-compile", {
			protocolId: "p-17",
			typeId: "club",
		});
		expect(club.blocks!.map((block) => block.data.status)).toEqual([
			"accepted",
			undefined,
		]);
		// Applying it on request writes it all the same.
		await expect(
			call("apply", { protocolId: "p-17", id: "M-64" }),
		).resolves.toEqual({ changed: true });
		// A motion without a number, and one without a category, are judged by nobody.
		text(
			motion("votes: 1/0/0"),
			motion('id: M-65; votes: 1/0/0; time: "20:00"'),
			// A vote that waits for the weight of a stranger's vote is no vote below the quorum.
			motion(
				"id: M-66; votes: { for: [dan, Stranger], against: [eve] }; category: weighted",
			),
		);
		expect(await lintData("p-17", ADMIN)).not.toHaveProperty("belowQuorum");
	});

	it("leaves out whoever another plugin excludes from one motion, also when applying its outcome", async () => {
		const meeting = text(
			motion(
				"id: M-63; votes: { for: [dan], against: [eve] }; category: weighted",
			),
			motion(
				"id: M-64; votes: { for: [dan], against: [eve] }; category: weighted",
			),
		);
		await compile(meeting);
		const [dan] = await call<{ personId: string }[]>(
			"listPeople",
			{ query: "dan" },
			ADMIN,
			PEOPLE,
		);
		eligible = ({ personId, motionId }) =>
			personId === dan!.personId && motionId === "M-64"
				? { eligible: false }
				: undefined;
		try {
			const cardOf = (index: number) =>
				card(meeting, club.blocks![index]!.data);
			expect(await cardOf(0)).toMatchObject({
				tally: { for: 1, against: 2, abstain: 0 },
				weightedTally: { for: 3, against: 2, abstain: 0 },
				outcome: { status: "accepted" },
			});
			expect(await cardOf(1)).toMatchObject({
				tally: { for: 0, against: 2, abstain: 0 },
				weightedTally: { for: 0, against: 2, abstain: 0 },
				outcome: { status: "declined" },
			});
			await fire("protocol.before-compile", {
				protocolId: "p-17",
				typeId: "club",
			});
			expect(club.blocks!.map((block) => block.data.status)).toEqual([
				"accepted",
				"declined",
			]);
		} finally {
			eligible = () => undefined;
		}
	});

	it("asks for the chair's casting vote on a tie, and records it", async () => {
		const meeting = text(
			motion(
				"id: M-65; votes: 2/2/0; weightedVotes: 2/2/0; category: weighted",
			),
		);
		await compile(meeting);
		const tie = await card(meeting, {
			id: "M-65",
			votes: "2/2/0",
			weightedVotes: "2/2/0",
			category: "weighted",
		});
		expect(tie.outcome).toEqual({ reason: "casting" });
		await call("record", { protocolId: "p-17", id: "M-65", casting: "for" });
		expect(club.blocks![0]!.data.casting).toBe("for");
		const decided = await card(meeting, {
			...club.blocks![0]!.data,
		});
		expect(decided).toMatchObject({
			casting: "for",
			outcome: { status: "accepted" },
		});
		await call("record", { protocolId: "p-17", id: "M-65", casting: null });
		expect(club.blocks![0]!.data).not.toHaveProperty("casting");
	});

	it("fills in the time of votes recorded on the meeting's day, and removes a time on request", async () => {
		const meeting = text(motion("id: M-66; category: weighted"));
		await compile(meeting);
		const now = vi
			.spyOn(Temporal.Now, "instant")
			.mockReturnValue(Temporal.Instant.from("2026-12-23T19:15:30Z"));
		try {
			await call("record", { protocolId: "p-17", id: "M-66", votes: "2/1/0" });
			expect(club.blocks![0]!.data).toMatchObject({
				votes: "2/1/0",
				time: "19:15",
			});
			// A time of its own stays.
			await call("record", {
				protocolId: "p-17",
				id: "M-66",
				votes: "2/1/0",
				weightedVotes: "4/1/0",
				time: "19:10",
			});
			expect(club.blocks![0]!.data).toMatchObject({
				time: "19:10",
				weightedVotes: "4/1/0",
			});
			await call("record", {
				protocolId: "p-17",
				id: "M-66",
				votes: "2/1/0",
				weightedVotes: null,
				time: null,
			});
			expect(club.blocks![0]!.data).toEqual({
				id: "M-66",
				category: "weighted",
				votes: "2/1/0",
			});
			// On another day nothing is filled in; nor for a protocol that does not exist.
			now.mockReturnValue(Temporal.Instant.from("2026-12-24T19:15:30Z"));
			await call("record", { protocolId: "p-17", id: "M-66", votes: "3/1/0" });
			expect(club.blocks![0]!.data).not.toHaveProperty("time");
			await expect(
				call("record", { protocolId: "p-never", id: "M-66", votes: "3/1/0" }),
			).resolves.toEqual({ changed: false });
		} finally {
			now.mockRestore();
		}
	});

	it("counts the attendance at the time that stands in the block, not in the text compiled last", async () => {
		const meeting = text(
			motion(
				'id: M-63; votes: 3/0/0; weightedVotes: 3/0/0; time: "19:00"; category: weighted',
			),
		);
		await compile(meeting);
		// The block now says 21:00, which the compiled text does not.
		club.blocks![0]!.data = { ...club.blocks![0]!.data, time: "21:00" };
		await expect(
			call("apply", { protocolId: "p-17", id: "M-63" }),
		).resolves.toEqual({ changed: true });
		expect(club.blocks![0]!.data.status).toBe("accepted");
	});
});

describe("without the optional plugins", () => {
	it("still lists, shows and writes, and prints nothing", async () => {
		const bare = await createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
			settings: { [MOTIONS]: { categories } },
			protocols,
			types: [{ id: "board", name: "Board", shortName: "BM" }],
		});
		try {
			const run = async (name: string, input: Record<string, unknown>) =>
				bare.db(MOTIONS).transaction(async (tx) =>
					bare.action(MOTIONS, name)!.def.handler(input as never, {
						db: tx,
						actor: ADMIN as never,
					}),
				);
			await expect(run("printable", {})).resolves.toEqual({ printable: false });
			await expect(
				run("print", { protocolId: "p-4", id: "M-21" }),
			).resolves.toEqual({ queued: false });
			await expect(run("list", {})).resolves.toMatchObject({ people: false });
			await bare
				.settingsOf(MOTIONS)!
				.type("board")
				.set({ proposerGroup: "G-1" } as never, {} as never);
			await bare.hooks.run(
				"lint.occurrences" as never,
				{ protocolId: "p-11", actor: ADMIN } as never,
			);
			await expect(
				run("record", {
					protocolId: "p-11",
					id: "M-20",
					proposers: ["person:P-1"],
				}),
			).rejects.toThrow("error_person");
			await expect(
				run("card", { protocolId: "p-11", attributes: { id: "M-20" } }),
			).resolves.toMatchObject({ people: false, printable: false });
		} finally {
			await bare.close();
		}
	});
});

describe("the search sync without the search plugin", () => {
	it("does nothing and queues nothing", async () => {
		const queued = host.enqueued.length;
		await host.runJob(MOTIONS, "sync-search", {});
		expect(host.enqueued.length).toBe(queued);
	});
});
