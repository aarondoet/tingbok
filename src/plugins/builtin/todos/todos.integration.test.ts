import {
	definePlugin,
	defineServer,
	syntaxContributions,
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
import * as v from "valibot";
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
import { TODO_SEQUENCE } from "./schema.ts";
import { issueId } from "./service.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import peopleManifest from "../people/manifest.ts";
import peopleServer from "../people/server.ts";
import server, { type TodosViewData } from "./server.ts";
import { globalSettings, typeSettings, userSettings } from "./manifest.ts";
import {
	type NotifyDeps,
	type OneOff,
	scanReminders,
	sendOneOff,
} from "./notify.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const TODOS = "builtin:todos" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const CALENDAR = "builtin:calendar" as PluginId;
const MAIL = "builtin:mail" as PluginId;
const ADMIN = { kind: "user", id: "u-admin" } as const;
const SYSTEM = { kind: "system" } as const;
/** Edits every protocol, and so reads its internal parts. */
const EDITOR = { kind: "user", id: "u-editor" } as const;

/** What the fake calendar holds and the fake mail queued. */
const events = new Map<string, Record<string, unknown>>();
const mails: Record<string, unknown>[] = [];
let smtp = true;

const BY_PLUGIN = { actor: { kind: "plugin", id: TODOS } } as const;
const message = Object.assign(() => "x", { key: "x" }) as never;
const fake = (id: PluginId, version: string, exports: object) => ({
	manifest: definePlugin({
		id,
		version,
		apiVersion: "^0.0.0",
		title: message,
		description: message,
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: () => exports as never,
	}) as never,
});

const fakeCalendar = fake(CALENDAR, "0.8.0", {
	registerSourceKind: () => {},
	upsertEvent: async (input: { sourceKey: string }) => {
		events.set(input.sourceKey, input);
	},
	removeEvent: async (sourceKey: string) => {
		events.delete(sourceKey);
	},
});
const fakeMail = fake(MAIL, "0.5.0", {
	isConfigured: async () => smtp,
	sendMail: async (input: { idempotencyKey: string }) => {
		if (!mails.some((sent) => sent.idempotencyKey === input.idempotencyKey)) {
			mails.push(input);
		}
		return { deliveryId: "d", state: "queued", duplicate: false };
	},
});

const registry = createSyntaxRegistry(
	syntaxContributions(manifest).map((contribution) => ({
		pluginId: TODOS,
		contribution,
	})),
);

/** A fake protocol whose tree and agenda are those of its text. */
const protocols: TestProtocol[] = [];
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
		draftedAt: `${date}T13:00:00Z`,
		publicText: "",
		internalText: "",
	};
	protocols.push(made);
	return made;
}

const database = await useTestDatabase();

const host: TestHost = await createTestHost({
	plugins: [
		{
			manifest: peopleManifest,
			server: peopleServer as never,
			migrations: fileURLToPath(new URL("../people/drizzle", import.meta.url)),
		},
		fakeCalendar,
		fakeMail,
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
	],
	database: databaseFromEnv(database.env),
	protocols,
	protocolAccess: { edit: ["u-editor"] },
	types: [
		{ id: "board", name: "Board", shortName: "BM" },
		{ id: "club", name: "Club", shortName: "CL" },
	],
	users: [
		{
			id: "u-anna",
			name: "Anna",
			email: "anna@example.org",
			locale: "en",
			username: "anna",
		},
		{
			id: "u-solo",
			name: "Solo",
			email: "solo@example.org",
			locale: "en",
			username: "solo",
		},
		{ id: "u-admin", name: "Admin", email: "admin@example.org", locale: "en" },
	],
});
afterAll(() => host.close());

/** The todo IDs the texts below refer to. The compile gives IDs out, so each one is issued before its text. */
const TODO_IDS = [
	"T-1",
	"T-2",
	"T-3",
	"T-4",
	"T-10",
	"T-11",
	"T-12",
	"T-13",
	"T-14",
	"T-20",
	"T-21",
	"T-22",
	"T-23",
	"T-24",
	"T-25",
	"T-26",
	"T-27",
	"T-28",
	"T-30",
	"T-40",
	"T-41",
	"T-50",
	"T-51",
	"T-52",
	"T-60",
	"T-62",
	"T-63",
	"T-99",
];
await issueIds({
	admin: host.admin,
	sequence: TODO_SEQUENCE,
	ids: TODO_IDS,
	issue: () => host.db(TODOS).transaction((tx) => issueId(tx, "p-1")),
});

/** Runs an action as the host does: in a transaction of the plugin's connection. */
async function call<T = Record<string, unknown>>(
	plugin: PluginId,
	name: string,
	input: Record<string, unknown>,
	actor: { kind: string; id?: string } = SYSTEM,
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
		.db(TODOS)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}
const compile = (p: TestProtocol) =>
	fire("protocol.compiled", { protocolId: p.id, typeId: p.typeId });

/** The names of the plugin's own events so far, with their payloads. */
async function outbox(): Promise<[string, Record<string, unknown>][]> {
	// raw-sql: the plugin's own outbox, read as the migrating login.
	const rows =
		await host.admin`SELECT name, payload FROM plugin_builtin_todos._outbox ORDER BY id`;
	return rows.map((row) => [row.name, row.payload]);
}

type Dto = {
	id: string;
	status: string;
	draft: boolean;
	body: string;
	due?: string;
	typeName: string;
	protocols: number;
	assignees: { handle: string; name: string; kind: string }[];
	mine?: { direct: boolean; groups: string[] };
};
const list = (input: Record<string, unknown> = {}, actor = ADMIN as object) =>
	call<{
		people: boolean;
		types: { name: string; open: number }[];
		todos: Dto[];
	}>(TODOS, "list", { scope: "all", ...input }, actor as never);

const assign = host.identityAssign(TODOS)!;
const newId = (protocolId: string, namespace = "T") =>
	assign({ namespace, protocolId } as never);

const createPerson = async (input: Record<string, unknown>) =>
	(
		await call<{ value: { personId: string } }>(
			PEOPLE,
			"createPerson",
			input,
			ADMIN,
		)
	).value.personId;

const first = protocol("p-1", "2099-03-02");
const second = protocol("p-2", "2099-04-01");

// An account becomes a member of the people registry, as P-1.
await fire("user.created", {
	userId: "u-anna",
	username: "anna",
	name: "Anna Bauer",
	email: "anna@example.org",
	locale: "en",
});
const ben = await createPerson({
	displayName: "Ben Keller",
	kind: "contact",
	handle: "ben",
	email: "ben@example.org",
});
const group = (
	await call<{ value: { groupId: string } }>(
		PEOPLE,
		"createGroup",
		{ displayName: "Workgroup", handle: "workgroup" },
		ADMIN,
	)
).value.groupId;
await call(
	PEOPLE,
	"setGroupMembers",
	{ groupId: group, members: [{ personId: ben }, { personId: "P-1" }] },
	ADMIN,
);

describe("identity", () => {
	it("gives each todo the next number, and nothing of another namespace", async () => {
		const ids = await Promise.all([newId("p-1"), newId("p-1"), newId("p-1")]);
		expect(new Set(ids).size).toBe(3);
		expect(ids.every((id) => /^T-\d+$/.test(id!))).toBe(true);
		await expect(newId("p-1", "M")).resolves.toBeUndefined();
	});
});

describe("the projection", () => {
	it("creates a draft todo at the compile, with its event, deadline and reminder job", async () => {
		write(
			first,
			"## Hall",
			"",
			"- [ ] Get a quote {#T-1 assignees=anna,workgroup due=2099-03-20 remind=+10h}",
			"- [ ] Send minutes {#T-2}",
			"",
			"## Salaries {internal}",
			"",
			"- [ ] SECRET raise {#T-3 assignees=ben}",
		);
		await compile(first);

		const { todos, types } = await list();
		expect(todos.map((t) => [t.id, t.draft, t.status])).toEqual([
			["T-1", true, "open"],
			["T-2", true, "open"],
		]);
		expect(todos[0]).toMatchObject({
			typeName: "Board",
			body: "Get a quote",
			due: "2099-03-20",
			assignees: [
				{ handle: "anna", name: "Anna Bauer", kind: "person" },
				{ handle: "workgroup", name: "Workgroup", kind: "people-group" },
			],
		});
		expect(types).toEqual([expect.objectContaining({ open: 2 })]);
		expect((await outbox()).map(([name]) => name)).toContain(
			"builtin:todos/todo.created",
		);
		expect(events.get("builtin:todos/deadline:T-1")).toMatchObject({
			title: "T-1 Get a quote",
			audience: { users: ["u-anna"] },
		});
		expect(host.enqueued).toContainEqual({
			name: "builtin:todos/remind",
			key: "p-1:T-1",
			payload: {
				protocolId: "p-1",
				todoId: "T-1",
				instant: "2099-03-02T23:00:00Z",
			},
		});
		expect(host.enqueued.map((job) => job.name)).toContain(
			"builtin:todos/scan",
		);
	});

	it("creates no todo for a typed ID that was never issued", async () => {
		const unissued = protocol("p-unissued", "2026-05-01");
		write(unissued, "- [ ] Typed by hand {#T-9999 assignees=anna}");
		await compile(unissued);
		expect((await list()).todos.map((t) => t.id)).not.toContain("T-9999");
	});

	it("shows an internal todo only to a reader of internal parts", async () => {
		expect((await list()).todos.map((t) => t.id)).not.toContain("T-3");
		expect((await list({}, SYSTEM)).todos.map((t) => t.id)).toContain("T-3");
		await expect(call(TODOS, "get", { id: "T-3" }, ADMIN)).resolves.toEqual({
			places: [],
			changes: [],
			people: true,
		});
	});

	it("takes the latest occurrence as the current state and keeps the history", async () => {
		write(second, "## Old business", "", "- [x] {#T-1}", "", "See [[T-2]].");
		await compile(second);

		const found = await call<{
			todo: Dto;
			places: { protocolId: string; kind: string; status?: string }[];
		}>(TODOS, "get", { id: "T-1" }, ADMIN);
		expect(found.todo).toMatchObject({
			status: "resolved",
			body: "Get a quote",
			protocols: 2,
		});
		expect(found.places.map((p) => [p.protocolId, p.kind, p.status])).toEqual([
			["p-1", "occurrence", "open"],
			["p-2", "occurrence", "resolved"],
		]);
		const referenced = await call<{ places: { kind: string }[] }>(
			TODOS,
			"get",
			{ id: "T-2" },
			ADMIN,
		);
		expect(referenced.places.map((p) => p.kind)).toEqual([
			"occurrence",
			"reference",
		]);
		expect(events.has("builtin:todos/deadline:T-1")).toBe(false);
		expect(await outbox()).toContainEqual([
			"builtin:todos/todo.status-changed",
			{ todoId: "T-1", from: "open", to: "resolved" },
		]);
	});

	it("clears the draft flag on publish and sets it on unpublish", async () => {
		await fire("protocol.publish", { protocolId: "p-1", typeId: "board" });
		expect((await list()).todos.find((t) => t.id === "T-2")?.draft).toBe(false);
		await fire("protocol.unpublish", { protocolId: "p-1", typeId: "board" });
		expect((await list()).todos.find((t) => t.id === "T-2")?.draft).toBe(true);
	});

	it("keeps a todo removed from its origin that occurs elsewhere, and deletes the others", async () => {
		write(first, "## Hall", "", "Nothing left.");
		await compile(first);

		const { todos } = await list({}, SYSTEM);
		expect(todos.map((t) => t.id)).toEqual(["T-1"]);
		expect(todos[0]).toMatchObject({ protocols: 1, status: "resolved" });
		expect(await outbox()).toContainEqual([
			"builtin:todos/todo.deleted",
			{ todoId: "T-2" },
		]);
		expect(host.enqueued.map((job) => job.key)).not.toContain("p-1:T-1");

		await fire("protocol.delete", { protocolId: "p-2" });
		expect((await list({}, SYSTEM)).todos).toEqual([]);
	});

	it("follows a changed date of a protocol, and ignores hooks for protocols it cannot read", async () => {
		write(first, "- [ ] one {#T-4}");
		write(second, "- [/] {#T-4}");
		await compile(first);
		await compile(second);
		expect((await list()).todos[0]).toMatchObject({ status: "in-progress" });
		second.date = "2099-02-01";
		await fire("protocol.update-meta", { protocolId: "p-2" });
		expect((await list()).todos[0]).toMatchObject({ status: "open" });
		second.date = "2099-04-01";
		await fire("protocol.update-meta", { protocolId: "p-2" });
		await fire("protocol.update-meta", { protocolId: "missing" });
		await fire("protocol.compiled", { protocolId: "missing", typeId: "board" });
		await fire("protocol.delete", { protocolId: "p-1" });
		await fire("protocol.delete", { protocolId: "p-2" });
		expect((await list()).todos).toEqual([]);
	});
});

describe("reading", () => {
	const third = protocol("p-3", "2099-05-01");
	const other = protocol("p-4", "2099-06-01", "club");

	it("filters lists by status, assignee, tag, due date and type", async () => {
		write(
			first,
			"## Hall",
			"",
			"- [ ] Paint #hall {#T-10 assignees=ben due=2099-03-10}",
			"- [/] Sweep {#T-11 assignees=workgroup due=2099-04-10}",
			"- [?] Wait {#T-12 assignees=nobody}",
		);
		write(other, "- [ ] Club things {#T-13}");
		await compile(first);
		await compile(other);
		const ids = async (input: Record<string, unknown>) =>
			(await list(input)).todos.map((t) => t.id);
		expect(await ids({ status: ["waiting"] })).toEqual(["T-12"]);
		// A person matches their own todos; a group also matches those of its members.
		expect(await ids({ assignee: "ben" })).toEqual(["T-10"]);
		expect(await ids({ assignee: "@workgroup" })).toEqual(["T-10", "T-11"]);
		expect(await ids({ tag: "#Hall" })).toEqual(["T-10"]);
		expect(await ids({ dueFrom: "2099-04-01" })).toEqual(["T-11"]);
		expect(await ids({ dueTo: "2099-03-31" })).toEqual(["T-10"]);
		expect(await ids({ typeId: "club" })).toEqual(["T-13"]);
		expect((await list()).todos[2]).toMatchObject({
			assignees: [{ handle: "nobody", name: "nobody", kind: "unknown" }],
		});
	});

	it("lists a user's own todos by person and group", async () => {
		const mine = async (id: string) =>
			(await list({ scope: "mine" }, { kind: "user", id })).todos.map((t) => [
				t.id,
				t.mine,
			]);
		expect(await mine("u-anna")).toEqual([
			["T-11", { direct: false, groups: ["Workgroup"] }],
		]);
		expect(await mine("u-solo")).toEqual([]);
		expect((await list({ scope: "mine" }, SYSTEM)).todos).toEqual([]);
	});

	it("lists the todos of a protocol and of a todos block", async () => {
		write(third, "## Later", "", "- [ ] new {#T-14}");
		await compile(third);
		const of = await call<{ todos: Dto[] }>(
			TODOS,
			"ofProtocol",
			{ protocolId: "p-3" },
			ADMIN,
		);
		expect(of.todos.map((t) => t.id)).toEqual(["T-14"]);

		const query = async (
			attributes: Record<string, unknown>,
			protocolId = "p-3",
			actor: object = ADMIN,
		) => {
			const found = await call<{
				invalid: boolean;
				assigneeIgnored: boolean;
				todos: Dto[];
			}>(TODOS, "query", { protocolId, attributes }, actor as never);
			return { ...found, todos: found.todos.map((t) => t.id) };
		};
		// Only earlier protocols count.
		expect((await query({})).todos).toEqual(["T-10", "T-11", "T-12"]);
		expect((await query({ status: "open" })).todos).toEqual(["T-10"]);
		expect((await query({ type: "BM" })).todos).toEqual([
			"T-10",
			"T-11",
			"T-12",
		]);
		expect((await query({ type: ["CL"] })).todos).toEqual([]);
		expect((await query({ status: "done" })).invalid).toBe(true);
		expect((await query({}, "missing")).todos).toEqual([]);
		expect((await query({}, "p-3", { kind: "anonymous" })).todos).toEqual([]);
	});

	it("loads the todos of each block for the reader of a protocol", async () => {
		const [view] = host.surfaces(TODOS).views;
		expect(view!.lang).toBe("todos");
		const load = async (reader: ActorRef) =>
			(
				(await view!.load(
					{
						protocolId: "p-3",
						version: "public",
						blocks: [{ status: "open" }, { status: "done" }].map(
							(attributes) => ({ attributes, body: "" }),
						),
					},
					reader,
				)) as TodosViewData[]
			).map(({ todos, ...rest }) => ({
				...rest,
				todos: todos.map((todo) => todo.id),
			}));
		await expect(load(ADMIN)).resolves.toEqual([
			{ invalid: false, linked: true, todos: ["T-10"] },
			// The filter of the block only takes the statuses of work that is left.
			{ invalid: true, linked: true, todos: [] },
		]);
		await expect(load({ kind: "anonymous" })).resolves.toMatchObject([
			{ invalid: false, todos: [] },
			{ invalid: true, todos: [] },
		]);
	});

	it("gives the lint every known ID, with text only from earlier protocols", async () => {
		const [found] = (await host.hooks.run("lint.occurrences", {
			protocolId: "p-3",
			actor: SYSTEM,
		})) as unknown as [
			{ namespace: string; occurrences: Record<string, unknown>[] },
		];
		expect(found.namespace).toBe("T");
		expect(found.occurrences).toContainEqual({
			id: "T-10",
			protocolId: "p-1",
			status: "open",
			body: "Paint #hall",
		});
		expect(found.occurrences).toContainEqual({ id: "T-14", protocolId: "" });
		const [elsewhere] = (await host.hooks.run("lint.occurrences", {
			protocolId: "missing",
			actor: SYSTEM,
		})) as unknown as [{ occurrences: Record<string, unknown>[] }];
		expect(elsewhere.occurrences.every((o) => !("body" in o))).toBe(true);
	});

	it("claims the names of the assignees field through the people plugin", async () => {
		const claims = (field: string, name: string) =>
			host.hooks.run("mention.resolve", {
				name,
				field,
				protocolId: "p-1",
				typeId: "board",
			}) as unknown as Promise<{ pluginId: string; tier: string }[]>;
		const own = async (field: string, name: string) =>
			(await claims(field, name)).filter((claim) => claim.pluginId === TODOS);
		expect(await own("assignees", "anna")).toEqual([
			expect.objectContaining({ tier: "field", kind: "person" }),
		]);
		expect(await own("assignees", "workgroup")).toEqual([
			expect.objectContaining({ kind: "people-group", id: group }),
		]);
		expect(await own("assignees", "nobody")).toEqual([]);
		expect(await own("proposers", "anna")).toEqual([]);
	});

	it("says which optional features work", async () => {
		await expect(call(TODOS, "status", {}, ADMIN)).resolves.toEqual({
			people: true,
			calendar: true,
			mail: true,
		});
	});
});

describe("carry-over", () => {
	it("appends the type's open todos of earlier protocols as lines with their IDs", async () => {
		const next = protocol("p-5", "2099-07-01");
		write(
			next,
			"## Old business",
			"",
			"- [ ] {#T-12}",
			"",
			"## More {internal}",
		);
		await expect(
			call(TODOS, "carryOptions", { protocolId: "p-5" }),
		).resolves.toEqual({
			agenda: [
				{ anchor: "old-business", title: "Old business" },
				{ anchor: "internal-1", title: "More" },
			],
			count: 3,
		});
		await expect(
			call(
				TODOS,
				"carryOver",
				{ protocolId: "p-5", anchor: "old-business" },
				EDITOR,
			),
		).resolves.toEqual({ added: 3 });
		expect(host.itemAppends.at(-1)).toMatchObject({
			protocolId: "p-5",
			anchor: "old-business",
			markdown: "- [ ] {#T-10}\n- [/] {#T-11}\n- [ ] {#T-14}",
		});
		await expect(
			call(TODOS, "carryOver", { protocolId: "p-5", anchor: "gone" }, EDITOR),
		).rejects.toThrow();
		const empty = protocol("p-6", "2000-01-01");
		write(empty, "## Item");
		await expect(
			call(TODOS, "carryOver", { protocolId: "p-6", anchor: "item" }, EDITOR),
		).resolves.toEqual({ added: 0 });
		await expect(
			call(TODOS, "carryOptions", { protocolId: "missing" }),
		).resolves.toEqual({ agenda: [], count: 0 });
	});
});

describe("reminders", () => {
	let now = Temporal.Instant.from("2099-03-09T09:00:00Z");
	const at = (instant: string) => {
		now = Temporal.Instant.from(instant);
	};
	// The sending functions as the server wires them, with the test's clock.
	const deps = (): NotifyDeps => ({
		db: host.db(TODOS),
		people: () => host.exportsOf(PEOPLE) as never,
		mail: () => host.exportsOf(MAIL) as never,
		settings: async () =>
			v.parse(globalSettings, await host.settingsOf(TODOS)!.global.get())
				.reminders,
		typeSettings: async (typeId) =>
			v.parse(typeSettings, await host.settingsOf(TODOS)!.type(typeId).get())
				.reminders,
		wants: async (userId) =>
			v.parse(userSettings, await host.settingsOf(TODOS)!.user(userId).get())
				.reminders,
		timeZone: async () => "UTC",
		protocol: async (id) =>
			id === "p-1" ? { title: "Meeting p-1", date: "2099-03-02" } : undefined,
		baseUrl: "http://localhost",
		now: () => now,
		withheld: async () => false,
	});
	const scan = (run: string) => scanReminders(deps(), run);
	const draftedAt = "2099-03-02T13:00:00Z";
	const to = () => mails.map((mail) => mail.to).sort();

	it("sends each recipient one digest, once, however a person is reached", async () => {
		// Due 2099-03-10 (T-10, ben) and 2099-03-10 for the group, with anna also direct.
		write(
			first,
			"- [ ] Paint {#T-20 assignees=ben,workgroup due=2099-03-10}",
			"- [ ] Mine {#T-21 assignees=anna due=2099-03-10}",
		);
		await compile(first);
		mails.length = 0;
		at("2099-03-09T09:00:00Z");
		await scan("2099-03-09T09:00:00Z");
		await scan("2099-03-09T10:00:00Z");
		expect(to()).toEqual(["anna@example.org", "ben@example.org"]);
		const anna = mails.find((mail) => mail.to === "anna@example.org")!;
		expect(anna.idempotencyKey).toBe(
			"todos-reminders:person:P-1:2099-03-09T09:00:00Z",
		);
		expect(anna.text).toContain("T-20 Paint");
		expect(anna.text).toContain("T-21 Mine");
		expect(anna.text).toContain("http://localhost/x/builtin/todos/T-20");
		const external = mails.find((mail) => mail.to === "ben@example.org")!;
		expect(external.text).not.toContain("http");
	});

	it("honours opt-outs of users, the instance and a meeting type, and needs mail", async () => {
		mails.length = 0;
		at("2099-03-10T09:00:00Z");
		await host
			.settingsOf(TODOS)!
			.user("u-anna")
			.set({ reminders: false }, BY_PLUGIN);
		await host
			.settingsOf(TODOS)!
			.type("board")
			.set({ reminders: { enabled: false } }, BY_PLUGIN);
		await scan("a");
		expect(mails).toEqual([]);
		await host
			.settingsOf(TODOS)!
			.type("board")
			.set({ reminders: { enabled: true } }, BY_PLUGIN);
		smtp = false;
		await scan("b");
		expect(mails).toEqual([]);
		smtp = true;
		await scan("c");
		expect(to()).toEqual(["ben@example.org"]);
		await host
			.settingsOf(TODOS)!
			.user("u-anna")
			.set({ reminders: true }, BY_PLUGIN);
	});

	it("sends a one-off reminder for the time it was asked, unless the todo is done or moved", async () => {
		write(
			first,
			'- [ ] Call {#T-22 assignees=anna remind="2099-03-05 10:00"}',
			"- [ ] Old {#T-23 assignees=anna remind=2000-01-01}",
		);
		await compile(first);
		const job = () => host.enqueued.find((j) => j.key === "p-1:T-22")!;
		expect(job().payload).toMatchObject({ instant: "2099-03-05T10:00:00Z" });
		expect(host.enqueued.map((j) => j.key)).not.toContain("p-1:T-23");
		mails.length = 0;
		const run = (payload: unknown) =>
			sendOneOff(deps(), payload as OneOff, draftedAt);
		await run(job().payload);
		await run(job().payload);
		expect(to()).toEqual(["anna@example.org"]);
		expect(mails[0]!.subject).toBeDefined();
		expect(mails[0]!.idempotencyKey).toBe(
			"todos-remind:p-1:T-22:2099-03-05T10:00:00Z:person:P-1",
		);

		mails.length = 0;
		// A job of another time, of a todo that is gone, and without mail sends nothing.
		await run({
			...(job().payload as object),
			instant: "2099-03-04T00:00:00Z",
		});
		await run({ protocolId: "p-1", todoId: "T-99", instant: "x" });
		await run({ protocolId: "p-9", todoId: "T-22", instant: "x" });
		smtp = false;
		await run(job().payload);
		smtp = true;
		expect(mails).toEqual([]);

		const payload = job().payload;
		write(first, "- [x] Call {#T-22}");
		await compile(first);
		expect(host.enqueued.map((j) => j.key)).not.toContain("p-1:T-22");
		await run(payload);
		expect(mails).toEqual([]);
	});

	it("sends once when two instances scan at the same time", async () => {
		write(first, "- [ ] Twice {#T-27 assignees=ben due=2099-03-25}");
		await compile(first);
		mails.length = 0;
		at("2099-03-25T09:00:00Z");
		await Promise.all([scan("e"), scan("f")]);
		expect(to()).toEqual(["ben@example.org"]);
	});

	it("sends nothing without the mail plugin, and nothing to a handle that names nobody", async () => {
		await expect(
			scanReminders({ ...deps(), mail: () => undefined }, "g"),
		).resolves.toEqual({ mails: 0 });
		write(first, "- [ ] no one {#T-28 assignees=nobody due=2099-03-26}");
		await compile(first);
		mails.length = 0;
		at("2099-03-26T09:00:00Z");
		await scan("h");
		expect(mails).toEqual([]);
	});

	it("sends nothing while nothing is assigned or due", async () => {
		at("2099-03-20T09:00:00Z");
		write(
			first,
			"- [ ] no one {#T-24 due=2099-03-10}",
			"- [ ] unknown {#T-25 assignees=nobody due=2099-03-10}",
			"- [ ] later {#T-26 assignees=anna due=2100-01-01}",
		);
		await compile(first);
		mails.length = 0;
		await scan("d");
		expect(mails).toEqual([]);
	});

	it("leaves out a todo that another plugin keeps back, for that person and for good", async () => {
		write(
			first,
			"- [ ] Kept back {#T-20 assignees=ben,workgroup due=2099-03-28}",
			"- [ ] Sent {#T-21 assignees=anna due=2099-03-28}",
		);
		await compile(first);
		mails.length = 0;
		at("2099-03-27T09:00:00Z");
		const asked: unknown[] = [];
		const withheld: NotifyDeps["withheld"] = async (reminder) => {
			asked.push(reminder);
			return reminder.todoId === "T-20";
		};
		await scanReminders({ ...deps(), withheld }, "w-1");
		expect(asked).toHaveLength(3);
		expect(asked).toContainEqual({
			todoId: "T-20",
			personId: "P-1",
			kind: "digest",
		});
		// Ben has nothing else, so there is no mail for him.
		expect(to()).toEqual(["anna@example.org"]);
		expect(mails[0]!.text).toContain("T-21");
		expect(mails[0]!.text).not.toContain("T-20");
		// An hour later nobody is asked again, and nothing comes after all.
		await scanReminders({ ...deps(), withheld: async () => false }, "w-2");
		expect(mails).toHaveLength(1);
	});
});

describe("jobs", () => {
	it("runs the scan of an hour and a one-off reminder as the queue does", async () => {
		await host.runJob(TODOS, "scan", { slot: "2099-01-01T00:00:00Z" });
		await host.runJob(TODOS, "remind", {
			protocolId: "p-1",
			todoId: "T-99",
			instant: "x",
		});
		expect(host.enqueued.map((job) => job.name)).toContain(
			"builtin:todos/scan",
		);
	});
});

describe("plugin events", () => {
	it("starts the scan when enabled and rewrites deadlines when people change", async () => {
		write(first, "- [ ] Due {#T-30 assignees=workgroup due=2099-03-20}");
		await compile(first);
		events.clear();
		await fire("builtin:people/membership.added", {
			groupId: group,
			personId: "P-1",
		});
		expect(events.has("builtin:todos/deadline:T-30")).toBe(true);
		events.clear();
		await fire("plugin.enable", { pluginId: TODOS });
		await fire("plugin.enable", { pluginId: CALENDAR });
		expect(events.has("builtin:todos/deadline:T-30")).toBe(true);
		await fire("plugin.disable", { pluginId: PEOPLE });
		await fire("plugin.disable", { pluginId: MAIL });
	});
});

describe("a todos block in a PDF", () => {
	const render = (payload: Record<string, unknown>) =>
		host.db(TODOS).transaction((tx) =>
			host.hooks.run("export.pdf.block" as never, payload as never, {
				tx,
				inner: async () => "core",
			}),
		);
	const payload = {
		protocolId: "p-8",
		typeId: "board",
		block: "todos",
		attributes: {},
		body: "",
		version: "public",
	};

	it("lists what every reader of that version may read", async () => {
		const earlier = protocol("p-7", "2099-07-01");
		protocol("p-8", "2099-08-01");
		write(
			earlier,
			"- [ ] Fix A & B {#T-40 assignees=anna due=2099-07-10}",
			"",
			"## Salaries {internal}",
			"",
			"- [ ] Secret {#T-41}",
		);
		await compile(earlier);
		const open = String(await render(payload));
		expect(open).toContain("<strong>T-40</strong> Fix A &#38; B");
		expect(open).not.toContain("Secret");
		const internal = String(await render({ ...payload, version: "internal" }));
		expect(internal).toContain("Secret");
		// A meeting type whose readers are others sees none of it.
		const other = String(await render({ ...payload, typeId: "club" }));
		expect(other).not.toContain("T-40");
	});

	it("says when nothing matches and leaves other blocks and invalid filters to core", async () => {
		await expect(
			render({ ...payload, attributes: { tag: "none" } }),
		).resolves.toContain("<p>");
		await expect(
			render({ ...payload, attributes: { status: "nonsense" } }),
		).resolves.toBe("core");
		await expect(render({ ...payload, block: "other" })).resolves.toBe("core");
	});
});

describe("the plugin's own reminder wiring", () => {
	it("sends a queued one-off reminder with the protocol's title and the user's choice", async () => {
		write(
			first,
			'- [ ] Wired {#T-50 assignees=anna remind="2099-03-06 08:00"}',
		);
		await compile(first);
		const { payload } = host.enqueued.find((j) => j.key === "p-1:T-50")!;
		mails.length = 0;
		await host.runJob(TODOS, "remind", payload);
		expect(mails).toEqual([
			expect.objectContaining({
				to: "anna@example.org",
				text: expect.stringContaining("T-50 Wired"),
			}),
		]);
		// The protocol that raised it may be gone by the time of the job: the reminder still goes out.
		mails.length = 0;
		const index = protocols.indexOf(first);
		protocols.splice(index, 1);
		await host.runJob(TODOS, "remind", payload);
		protocols.splice(index, 0, first);
		expect(mails).toHaveLength(1);
		// Without a title the slug stands for the protocol, and a published one is not called a draft.
		mails.length = 0;
		const { title } = first;
		delete (first as Partial<TestProtocol>).title;
		await fire("protocol.publish", { protocolId: "p-1", typeId: "board" });
		await host.runJob(TODOS, "remind", payload);
		await fire("protocol.unpublish", { protocolId: "p-1", typeId: "board" });
		first.title = title;
		expect(mails[0]!.text).not.toContain("mail_draft");
		// A job of a protocol the plugin never saw has no time to stand for.
		await host.runJob(TODOS, "remind", {
			...(payload as object),
			protocolId: "nowhere",
		});
		expect(mails).toHaveLength(1);
	});

	it("queues no reminder for a todo that is done", async () => {
		write(first, '- [x] Done {#T-51 remind="2099-03-06 08:00"}');
		await compile(first);
		expect(host.enqueued.map((j) => j.key)).not.toContain("p-1:T-51");
	});

	it("says nothing changed when the same text is compiled again, and cancels with the protocol", async () => {
		write(first, '- [ ] Same {#T-52 remind="2099-03-06 08:00"}');
		await compile(first);
		const events = (await outbox()).length;
		await compile(first);
		expect(
			(await outbox())
				.slice(events)
				.filter(([name]) => name !== "builtin:todos/todo.changed"),
		).toEqual([]);
		expect(host.enqueued.map((j) => j.key)).toContain("p-1:T-52");
		await fire("protocol.delete", { protocolId: "p-1" });
		expect(host.enqueued.map((j) => j.key)).not.toContain("p-1:T-52");
	});
});

describe("a protocol that says little", () => {
	it("shows a todo of a protocol without a title, a type, a draft instant or an agenda", async () => {
		const bare = protocol("p-60", "2099-09-01", "gone");
		delete (bare as Partial<TestProtocol>).title;
		delete (bare as Partial<TestProtocol>).draftedAt;
		write(bare, "- [ ] Alone {#T-60}");
		delete (bare as Partial<TestProtocol>).agenda;
		await compile(bare);
		// No protocol is of the todo's type any more, so it has no name.
		bare.typeId = "board";
		const found = await call<{ todo: Dto; places: object[] }>(
			TODOS,
			"get",
			{ id: "T-60" },
			ADMIN,
		);
		expect(found.todo.typeName).toBe("");
		expect(found.places).toEqual([
			expect.objectContaining({ title: "p-60", typeName: "Board" }),
		]);
		expect(found.places[0]).not.toHaveProperty("agendaTitle");
		expect(found.places[0]).not.toHaveProperty("agendaAnchor");

		// The same when it goes between the check of the rights and the read of its title.
		const read = () =>
			call<{ places: object[] }>(TODOS, "get", { id: "T-60" }, ADMIN);
		expect(
			(await withoutAtLastLookup(protocols, bare.id, read)).places,
		).toEqual([]);

		// A protocol deleted a moment ago is left out of the places until the projection follows.
		protocols.splice(protocols.indexOf(bare), 1);
		await expect(
			call(TODOS, "get", { id: "T-60" }, ADMIN),
		).resolves.toMatchObject({ places: [], changes: [], people: true });
		await compile(bare);
	});

	it("carries nothing over when every status is switched off", async () => {
		const target = protocol("p-61", "2099-10-01");
		write(target, "## Item");
		await host
			.settingsOf(TODOS)!
			.global.set(
				{ carryOver: { open: false, inProgress: false, waiting: false } },
				BY_PLUGIN,
			);
		await expect(
			call(TODOS, "carryOptions", { protocolId: "p-61" }),
		).resolves.toMatchObject({ count: 0 });
		await host
			.settingsOf(TODOS)!
			.global.set(
				{ carryOver: { open: true, inProgress: true, waiting: true } },
				BY_PLUGIN,
			);
	});

	it("gives the lint an occurrence that names no status and no text", async () => {
		const early = protocol("p-62", "2098-01-01");
		write(early, "```todo", "---", "id: T-62", "---", "```");
		await compile(early);
		const [found] = (await host.hooks.run("lint.occurrences", {
			protocolId: "p-61",
			actor: SYSTEM,
		})) as unknown as [{ occurrences: Record<string, unknown>[] }];
		expect(found.occurrences).toContainEqual({
			id: "T-62",
			protocolId: "p-62",
		});
	});

	it("takes the agenda of a protocol deleted during its compile as empty", async () => {
		const fleeting = protocol("p-63", "2099-11-01");
		write(fleeting, "## Item", "", "- [ ] Brief {#T-63}");
		const { tree } = fleeting;
		// The text is read before the agenda: the protocol goes in between.
		Object.defineProperty(fleeting, "tree", {
			get: () => {
				protocols.splice(protocols.indexOf(fleeting), 1);
				return tree;
			},
		});
		await compile(fleeting);
		// Nobody reads a protocol that is gone, so its todo is seen only once the protocol is back.
		const get = () => call<{ todo?: Dto }>(TODOS, "get", { id: "T-63" }, ADMIN);
		expect((await get()).todo).toBeUndefined();
		protocols.push(fleeting);
		expect((await get()).todo?.body).toBe("Brief");
		await fire("protocol.delete", { protocolId: "p-63" });
	});
});

describe("without the other plugins", () => {
	it("says that neither people, the calendar nor mail work", async () => {
		const alone = await createTestHost({
			plugins: [
				{
					manifest,
					server: server as never,
					migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
				},
			],
			database: databaseFromEnv(database.env),
		});
		const status = alone.action(TODOS, "status")!;
		await expect(
			alone
				.db(TODOS)
				.transaction(async (tx) =>
					status.def.handler({} as never, { db: tx, actor: ADMIN as never }),
				),
		).resolves.toEqual({ people: false, calendar: false, mail: false });
		await alone.close();
	});
});

describe("the search sync without the search plugin", () => {
	it("does nothing and queues nothing", async () => {
		const queued = host.enqueued.length;
		await host.runJob(TODOS, "sync-search", {});
		expect(host.enqueued.length).toBe(queued);
	});
});
