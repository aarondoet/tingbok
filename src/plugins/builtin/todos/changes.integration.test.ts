/*
 * Changing todos outside of their protocols and writing new ones into a protocol, on the plugin's page and through
 * its exports: who may, what is refused, and what a change does to the todo.
 */
import {
	AccessDenied,
	definePlugin,
	defineServer,
	type I18nKey,
	type PluginId,
	syntaxContributions,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { indexableTree } from "../../../lib/server/indexer/project.ts";
import { agendaOf } from "../../../lib/syntax/agenda.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import en from "./messages/en.json" with { type: "json" };
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import peopleManifest from "../people/manifest.ts";
import peopleServer from "../people/server.ts";
import manifest from "./manifest.ts";
import { todoChange } from "./schema.ts";
import type { TodoDto } from "./dto.ts";
import server, { type ChangeDto } from "./server.ts";
import { changeTodo, forgetChanges, load } from "./service.ts";
import type { TodosExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const TODOS = "builtin:todos" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const BOT = "example:bot" as PluginId;
const MAIL = "builtin:mail" as PluginId;
const SYSTEM: ActorRef = { kind: "system" };
const ADMIN: ActorRef = { kind: "user", id: "u-admin" };
const EDITOR: ActorRef = { kind: "user", id: "u-editor" };
const ANNA: ActorRef = { kind: "user", id: "u-anna" };
/** Reads everything public and is assigned to nothing. */
const READER: ActorRef = { kind: "user", id: "u-reader" };
const TOKEN: ActorRef = { kind: "token", id: "k-1" };

const message = Object.assign(() => "x", { key: "x" }) as never;
/** What the bot refuses, and what it was asked. */
let refuse: I18nKey | undefined;
const asked: Record<string, unknown>[] = [];
const reminders: Record<string, unknown>[] = [];
const mails: { to: string; text: string }[] = [];

const small = (id: PluginId, setup: (ctx: never) => unknown) => ({
	manifest: definePlugin({
		id,
		version: "0.5.0",
		apiVersion: "^0.0.0",
		title: message,
		description: message,
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: setup as never,
	}) as never,
});
type BotContext = {
	plugins: { get(id: string): unknown };
	hooks: {
		collect(
			point: string,
			handler: (payload: Record<string, unknown>) => unknown,
		): void;
	};
};
const bot = small(BOT, (ctx: BotContext) => {
	const answer =
		(log: Record<string, unknown>[]) => (payload: Record<string, unknown>) => {
			log.push(payload);
			return refuse && { reason: refuse };
		};
	ctx.hooks.collect("builtin:todos/todo.before-change", answer(asked));
	ctx.hooks.collect("builtin:todos/reminder.before-send", answer(reminders));
	return { todos: () => ctx.plugins.get(TODOS) };
});
const fakeMail = small(MAIL, () => ({
	isConfigured: async () => true,
	sendMail: async (input: { to: string; text: string }) => {
		mails.push(input);
		return { deliveryId: "d", state: "queued", duplicate: false };
	},
}));

const registry = createSyntaxRegistry(
	syntaxContributions(manifest).map((contribution) => ({
		pluginId: TODOS,
		contribution,
	})),
);
const protocols: TestProtocol[] = [];
function write(protocol: TestProtocol, ...lines: string[]) {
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
}
function protocol(
	id: string,
	date: string,
	typeId = "board",
	status: TestProtocol["status"] = "draft",
): TestProtocol {
	const made: TestProtocol = {
		id,
		slug: id,
		title: `Meeting ${id}`,
		typeId,
		date,
		status,
		draftedAt: `${date}T13:00:00Z`,
		publicText: "",
		internalText: "",
	};
	protocols.push(made);
	return made;
}

const database = await useTestDatabase();
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const host: TestHost = await createTestHost({
	plugins: [
		{
			manifest: peopleManifest,
			server: peopleServer as never,
			migrations: at("../people/drizzle"),
		},
		fakeMail,
		bot,
		{ manifest, server: server as never, migrations: at("./drizzle") },
	],
	database: databaseFromEnv(database.env),
	protocols,
	protocolAccess: { edit: ["u-editor"] },
	types: [
		{ id: "board", name: "Board", shortName: "BM" },
		{ id: "club", name: "Club", shortName: "CL" },
		{ id: "guild", name: "Guild", shortName: "GU" },
	],
	users: ["admin", "editor", "anna", "reader"].map((name) => ({
		id: `u-${name}`,
		name: name[0]!.toUpperCase() + name.slice(1),
		email: `${name}@example.org`,
		locale: "en",
		username: name,
	})),
});
afterAll(() => host.close());

async function call<T = Record<string, unknown>>(
	plugin: PluginId,
	name: string,
	input: Record<string, unknown>,
	actor: ActorRef = SYSTEM,
): Promise<T> {
	return (await host.db(plugin).transaction(async (tx) =>
		host.action(plugin, name)!.def.handler(input as never, {
			db: tx,
			actor: actor as never,
		}),
	)) as T;
}
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(TODOS)
		.transaction((tx) => host.hooks.run(point as never, payload, { tx }));
	await host.deliverEvents();
}
const compile = (p: TestProtocol) =>
	fire("protocol.compiled", { protocolId: p.id, typeId: p.typeId });

const change = (
	id: string,
	input: Record<string, unknown>,
	actor: ActorRef = EDITOR,
) => call<{ todo?: TodoDto }>(TODOS, "change", { id, change: input }, actor);
const get = (id: string, actor: ActorRef = EDITOR) =>
	call<{
		todo?: TodoDto;
		places: { protocolId: string; status?: string }[];
		changes: ChangeDto[];
	}>(TODOS, "get", { id }, actor);

/** The exports of the todos as the bot gets them, for an actor. */
const exported = <T>(
	actor: ActorRef,
	run: (todos: TodosExports) => Promise<T>,
): Promise<T> =>
	host.as(actor, () =>
		run((host.exportsOf(BOT) as { todos(): TodosExports }).todos()),
	);

const outbox = async () =>
	(await host.admin`SELECT name, payload FROM plugin_builtin_todos._outbox ORDER BY id`) as unknown as {
		name: string;
		payload: Record<string, unknown>;
	}[];
const audits = async (subject: string) =>
	(await host.admin`
		SELECT action, data, actor_kind, actor_id FROM plugin_builtin_todos._audit
		WHERE subject = ${subject} ORDER BY id`) as unknown as {
		action: string;
		data: Record<string, unknown>;
		actor_kind: string | null;
		actor_id: string | null;
	}[];

/** The text of a message key, as an `ActionAbort` with it carries it. */
const aborts = (key: string) => ({
	reason: expect.objectContaining({ key: expect.stringContaining(key) }),
});

await fire("user.created", {
	userId: "u-anna",
	username: "anna",
	name: "Anna Bauer",
	email: "anna@example.org",
	locale: "en",
});
await call(
	PEOPLE,
	"createPerson",
	{
		displayName: "Ben Keller",
		kind: "contact",
		handle: "ben",
		email: "ben@example.org",
	},
	ADMIN,
);
const workgroup = (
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
	{ groupId: workgroup, members: [{ personId: "P-1" }] },
	ADMIN,
);

/** A protocol of its own with a todo of its own, compiled; `{id}` in the lines is the todo's number. */
let day = 0;
async function raised(...lines: string[]) {
	day += 1;
	const date = `2099-05-${String(day).padStart(2, "0")}`;
	const made = protocol(`r-${day}`, date);
	const id = (await host.identityAssign(TODOS)!({
		namespace: "T",
		protocolId: made.id,
	} as never))!;
	const text = (list: string[]) =>
		list.map((line) => line.replaceAll("{id}", id));
	write(made, ...text(lines));
	await compile(made);
	return {
		id,
		protocol: made,
		rewrite: async (...next: string[]) => {
			write(made, ...text(next));
			await compile(made);
		},
	};
}

beforeEach(() => {
	refuse = undefined;
	asked.length = 0;
	reminders.length = 0;
	mails.length = 0;
});

describe("changing a todo outside of its protocols", () => {
	it("lets an editor change every field but the text, and says who did", async () => {
		const { id, protocol: origin } = await raised(
			"## Hall",
			"",
			"- [ ] Get a quote {#{id} assignees=anna due=2099-06-01}",
		);
		const { todo } = await change(id, {
			status: "waiting",
			assignees: ["@ben", "workgroup"],
			tags: ["#hall"],
			due: null,
			start: "2099-05-20",
			since: "2099-05-21",
			waiting: "the offer",
		});
		expect(todo).toMatchObject({
			id,
			status: "waiting",
			tags: ["hall"],
			start: "2099-05-20",
			since: "2099-05-21",
			waiting: "the offer",
			body: "Get a quote",
			may: { status: true, edit: true },
		});
		expect(todo!.due).toBeUndefined();
		expect(todo!.assignees.map(({ handle }) => handle)).toEqual([
			"ben",
			"workgroup",
		]);
		const { changes, places } = await get(id);
		expect(changes).toEqual([
			expect.objectContaining({
				at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/),
				by: "Editor",
				status: "waiting",
				due: null,
				assignees: [
					expect.objectContaining({ handle: "ben" }),
					expect.objectContaining({ handle: "workgroup" }),
				],
			}),
		]);
		expect(changes[0]).not.toHaveProperty("plugin");
		// The protocol still says what it said, and its text was not touched.
		expect(places).toEqual([
			expect.objectContaining({ protocolId: origin.id, status: "open" }),
		]);
		expect(origin.internalText).toContain("- [ ] Get a quote");
		const all = await outbox();
		const own = all.filter(
			({ payload }) =>
				payload.todoId === id ||
				(payload.todoIds as string[] | undefined)?.includes(id),
		);
		expect(own.map(({ name }) => name.replace(`${TODOS}/`, ""))).toEqual([
			"todo.created",
			"todo.assigned",
			"todo.changed",
			"todo.status-changed",
			"todo.assigned",
			"todo.changed",
		]);
		expect(own[3]!.payload).toEqual({
			todoId: id,
			from: "open",
			to: "waiting",
		});
		// The audit names the fields, not what personal text they hold.
		expect(await audits(id)).toEqual([
			{
				action: "todo.changed",
				data: {
					fields: [
						"status",
						"assignees",
						"tags",
						"start",
						"due",
						"since",
						"waiting",
					],
					status: "waiting",
				},
				actor_kind: "user",
				actor_id: "u-editor",
			},
		]);
	});

	it("lets the people it is assigned to change the status, directly and through a group, and nothing else", async () => {
		for (const handle of ["anna", "workgroup"]) {
			const { id } = await raised(`- [ ] Call {#{id} assignees=${handle}}`);
			expect((await get(id, ANNA)).todo!.may).toEqual({
				status: true,
				edit: false,
			});
			await expect(
				change(id, { status: "resolved", due: "2099-06-01" }, ANNA),
			).rejects.toThrow(AccessDenied);
			expect(
				(await change(id, { status: "resolved" }, ANNA)).todo,
			).toMatchObject({
				status: "resolved",
			});
			expect((await get(id, READER)).todo!.may).toEqual({
				status: false,
				edit: false,
			});
			for (const actor of [READER, TOKEN]) {
				await expect(change(id, { status: "open" }, actor)).rejects.toThrow(
					AccessDenied,
				);
			}
			// Whoever is taken off the list may not change it any more.
			await change(id, { assignees: ["ben"] });
			await expect(change(id, { status: "open" }, ANNA)).rejects.toThrow(
				AccessDenied,
			);
		}
	});

	it("answers for a todo somebody may not see as for one that does not exist", async () => {
		const { id } = await raised(
			"## Staff {internal}",
			"",
			"- [ ] SECRET {#{id} assignees=anna}",
		);
		for (const [todoId, actor] of [
			[id, ANNA],
			["T-99999", EDITOR],
		] as const) {
			await expect(
				change(todoId, { status: "resolved" }, actor),
			).rejects.toMatchObject(aborts("detail_missing"));
		}
		expect((await change(id, { status: "resolved" })).todo!.status).toBe(
			"resolved",
		);
	});

	it("records nothing when nothing differs", async () => {
		const { id } = await raised(
			"- [ ] Same {#{id} assignees=anna tags=hall due=2099-06-01}",
		);
		await change(id, {
			status: "open",
			assignees: ["anna"],
			tags: ["hall"],
			due: "2099-06-01",
			waiting: null,
		});
		expect((await get(id)).changes).toEqual([]);
		expect(await audits(id)).toEqual([]);
		expect(asked).toEqual([]);
	});

	it("refuses a handle that names nobody", async () => {
		const { id } = await raised("- [ ] Whose {#{id}}");
		await expect(
			change(id, { assignees: ["anna", "nobody"] }),
		).rejects.toMatchObject(aborts("error_unknown_assignee"));
	});

	it("keeps somebody unknown who already stands there", async () => {
		const { id } = await raised("- [ ] Whose {#{id} assignees=gone}");
		const { todo } = await change(id, { assignees: ["gone", "anna"] });
		expect(todo!.assignees.map(({ handle }) => handle)).toEqual([
			"gone",
			"anna",
		]);
	});

	it("asks the other plugins, and refuses with the reason of one", async () => {
		const { id } = await raised("- [ ] Guarded {#{id}}");
		refuse = message;
		await expect(change(id, { status: "resolved" })).rejects.toMatchObject({
			reason: message,
		});
		expect(asked).toEqual([
			{ todoId: id, change: { status: "resolved" }, userId: "u-editor" },
		]);
		expect((await get(id)).todo!.status).toBe("open");
		refuse = undefined;
		asked.length = 0;
		await exported(SYSTEM, (todos) => todos.setStatus(id, "resolved"));
		expect(asked).toEqual([{ todoId: id, change: { status: "resolved" } }]);
	});

	it("lets a later protocol overrule a change, and a recompile of an old line not", async () => {
		const { id, rewrite } = await raised("- [ ] Newest counts {#{id}}");
		await change(id, { status: "resolved" });
		await rewrite("Another paragraph.", "", "- [ ] Newest counts {#{id}}");
		expect((await get(id)).todo!.status).toBe("resolved");
		const later = protocol(`${id}-later`, "2099-12-01");
		write(later, `- [/] {#${id}}`);
		await compile(later);
		const { todo, places } = await get(id);
		expect(todo!.status).toBe("in-progress");
		expect(places.map((place) => place.status)).toEqual([
			"open",
			"in-progress",
		]);
	});

	it("queues the one-off reminders again for a todo that is open again", async () => {
		const { id, protocol: origin } = await raised(
			'- [ ] Call {#{id} assignees=anna remind="2099-07-01 10:00"}',
		);
		// It goes on in a later protocol that asks for no reminder.
		const later = protocol(`${id}-goes-on`, "2099-06-15");
		write(later, `- [ ] {#${id}}`);
		await compile(later);
		const key = `${origin.id}:${id}`;
		const queued = () => host.enqueued.filter((job) => job.key === key).length;
		const before = queued();
		expect(before).toBe(1);
		await change(id, { status: "in-progress" });
		await change(id, { status: "resolved" });
		const closed = queued();
		await change(id, { status: "open" });
		expect(queued()).toBeGreaterThanOrEqual(1);
		expect(closed).toBe(before);
	});

	it("keeps the changes of a todo whose line is cut and pasted, and forgets those of a lost one later", async () => {
		const line = "- [ ] Moved {#{id}}";
		const { id, rewrite } = await raised(line);
		await change(id, { status: "resolved" });
		await rewrite("Nothing.");
		expect((await get(id)).todo).toBeUndefined();
		await rewrite(line);
		expect((await get(id)).changes).toHaveLength(1);

		const db = host.db(TODOS);
		const stored = async () =>
			(await db.select().from(todoChange)).filter((row) => row.todoId === id);
		const later = Temporal.Now.instant().add({ hours: 1 }).toString();
		await forgetChanges(db, later);
		expect(await stored()).toHaveLength(1);
		await rewrite("Nothing.");
		await forgetChanges(db, "2000-01-01T00:00:00.000Z");
		expect(await stored()).toHaveLength(1);
		await forgetChanges(db, later);
		expect(await stored()).toEqual([]);
	});

	it("does nothing to a todo that was deleted in the meantime", async () => {
		const db = host.db(TODOS);
		const done = await changeTodo(
			db,
			{
				todoId: "T-99999",
				values: { status: "resolved" },
				by: {},
				at: "2099-01-01T00:00:00.000Z",
			},
			async () => expect.unreachable("there is nothing to tell"),
		);
		expect(done.changed).toEqual([]);
		expect(await load(db, ["T-99999"])).toEqual(new Map());
	});

	it("asks the type that raised the todo, also after its protocol moved to another", async () => {
		const { id, protocol: origin } = await raised("- [ ] Moves {#{id}}");
		origin.typeId = "guild";
		await fire("protocol.update-meta", { protocolId: origin.id });
		const { todo } = await change(id, { status: "resolved" });
		expect(todo).toMatchObject({
			status: "resolved",
			typeId: "board",
			may: { status: true, edit: true },
		});
	});

	it("lists a single todo by its number", async () => {
		const { id } = await raised("- [ ] Only this {#{id}}");
		const { todos } = await call<{ todos: TodoDto[] }>(
			TODOS,
			"list",
			{ scope: "all", id },
			READER,
		);
		expect(todos.map((todo) => todo.id)).toEqual([id]);
	});

	it("points the lint to a status that was set outside", async () => {
		const { id } = await raised("- [ ] Linted {#{id}}");
		await change(id, { status: "resolved" });
		const next = protocol(`${id}-next`, "2099-12-02");
		const lint = async (actor: ActorRef) => {
			const answers = (await host.hooks.run(
				"lint.occurrences" as never,
				{
					protocolId: next.id,
					actor,
				} as never,
			)) as unknown as {
				occurrences: { id: string; status?: string }[];
			}[];
			return answers
				.flatMap(({ occurrences }) => occurrences)
				.filter((entry) => entry.id === id)
				.map((entry) => entry.status);
		};
		expect(await lint(EDITOR)).toEqual(["open", "resolved"]);
	});
});

describe("the exports", () => {
	it("give a reader what the pages show, and the system everything", async () => {
		const { id, protocol: origin } = await raised(
			"- [ ] Read me {#{id} assignees=anna tags=export due=2099-06-01}",
		);
		const secret = await raised(
			"## Staff {internal}",
			"",
			"- [ ] SECRET {#{id} tags=export}",
		);
		const info = {
			id,
			typeId: "board",
			status: "open",
			assignees: ["anna"],
			tags: ["export"],
			due: "2099-06-01",
			body: "Read me",
			draft: true,
			createdOn: origin.date,
			protocolIds: [origin.id],
		};
		for (const actor of [READER, SYSTEM]) {
			expect(await exported(actor, (todos) => todos.get(id))).toEqual(info);
		}
		const tagged = (actor: ActorRef) =>
			exported(actor, async (todos) =>
				(await todos.list({ tag: ["export"] })).map((found) => found.id),
			);
		expect(await tagged(READER)).toEqual([id]);
		expect(await tagged(SYSTEM)).toEqual([id, secret.id]);
		expect(
			await exported(READER, (todos) => todos.get(secret.id)),
		).toBeUndefined();
		// The handle of a group finds the todos of its members.
		const found = await exported(READER, (todos) =>
			todos.list({
				protocolId: origin.id,
				assignee: ["workgroup"],
				typeIds: ["board"],
				status: ["open"],
				dueFrom: "2099-06-01",
				dueTo: "2099-06-01",
			}),
		);
		expect(found).toEqual([info]);
		expect(
			(await exported(READER, (todos) => todos.list())).length,
		).toBeGreaterThan(1);
		expect(
			await exported({ kind: "anonymous" }, (todos) => todos.list()),
		).toEqual([]);
	});

	it("give the public text of a todo, and nothing once its latest occurrence is internal", async () => {
		const { id, protocol: origin } = await raised("- [ ] In public {#{id}}");
		const textFor = (actor: ActorRef, todoId = id) =>
			exported(actor, (todos) => todos.publicText(todoId));
		const text = { protocolId: origin.id, body: "In public" };
		expect(await textFor(SYSTEM)).toEqual(text);
		expect(await textFor(READER)).toEqual(text);
		expect(await textFor({ kind: "anonymous" })).toBeUndefined();
		expect(await textFor(SYSTEM, "T-99999")).toBeUndefined();

		day += 1;
		const later = protocol(
			`r-${day}`,
			`2099-05-${String(day).padStart(2, "0")}`,
		);
		write(later, "## Staff {internal}", "", `- [ ] SECRET {#${id}}`);
		await compile(later);
		expect(
			await exported(SYSTEM, async (todos) => (await todos.get(id))?.body),
		).toBe("SECRET");
		expect(await textFor(SYSTEM)).toBeUndefined();
	});

	it("change a todo with the rights of whoever they are called for, and name the plugin", async () => {
		const { id } = await raised("- [ ] By a bot {#{id} assignees=anna}");
		await expect(
			exported(READER, (todos) => todos.setStatus(id, "resolved")),
		).rejects.toThrow(AccessDenied);
		await expect(
			exported(ANNA, (todos) => todos.assign(id, ["ben"])),
		).rejects.toThrow(AccessDenied);
		expect(
			await exported(ANNA, (todos) => todos.setStatus(id, "resolved")),
		).toEqual({ changed: true });
		expect(
			await exported(ANNA, (todos) => todos.setStatus(id, "resolved")),
		).toEqual({ changed: false });
		await exported(SYSTEM, (todos) => todos.assign(id, ["ben"]));
		await exported(SYSTEM, (todos) => todos.change(id, { due: "2099-06-03" }));
		expect((await get(id)).changes).toEqual([
			expect.objectContaining({ by: "Anna", plugin: BOT, status: "resolved" }),
			expect.objectContaining({ plugin: BOT }),
			expect.objectContaining({ plugin: BOT, due: "2099-06-03" }),
		]);
		expect((await get(id)).changes[1]).not.toHaveProperty("by");
		expect((await audits(id))[0]!.data).toEqual({
			fields: ["status"],
			status: "resolved",
			plugin: BOT,
		});
	});

	it("refuse a value that is none", async () => {
		const { id } = await raised("- [ ] Strict {#{id}}");
		for (const wrong of [
			{ status: "gone" },
			{ due: "tomorrow" },
			{ body: "Another text" },
			{ waiting: " " },
		]) {
			await expect(
				exported(SYSTEM, (todos) => todos.change(id, wrong as never)),
			).rejects.toThrow();
		}
	});
});

describe("a new todo", () => {
	const last = () => host.itemAppends.at(-1)!;

	it("becomes a line at the end of the last public agenda item, with a number", async () => {
		const target = protocol("n-1", "2099-08-01");
		write(target, "## Hall", "", "## Money", "", "## Staff {internal}");
		const made = await exported(EDITOR, (todos) =>
			todos.create({
				protocolId: target.id,
				text: " Order chairs ",
				assignees: ["@anna", "workgroup"],
				tags: ["hall"],
				due: "2099-09-01",
				status: "in-progress",
			}),
		);
		expect(made.protocolId).toBe(target.id);
		const publicItems = target.agenda!.filter((entry) => !entry.internal);
		expect(last()).toMatchObject({
			protocolId: target.id,
			anchor: publicItems.at(-1)!.anchor,
			markdown: `- [/] Order chairs {#${made.todoId} assignees=anna,workgroup due=2099-09-01 tags=hall}`,
		});
		// The number is known, so the compile takes the line as this todo.
		write(target, "## Hall", "", last().markdown);
		await compile(target);
		expect((await get(made.todoId)).todo).toMatchObject({
			status: "in-progress",
			body: "Order chairs",
		});
	});

	it("goes into the item that is named, and refuses one that does not exist", async () => {
		const target = protocol("n-2", "2099-08-02");
		write(target, "## One", "", "## Two");
		const [one] = target.agenda!;
		await exported(SYSTEM, (todos) =>
			todos.create({ protocolId: target.id, anchor: one!.anchor, text: "A" }),
		);
		expect(last().anchor).toBe(one!.anchor);
		for (const wrong of [
			{ protocolId: target.id, anchor: "none" },
			{ protocolId: "no-such-protocol" },
		]) {
			await expect(
				exported(SYSTEM, (todos) => todos.create({ ...wrong, text: "A" })),
			).rejects.toMatchObject(aborts("error_agenda_item"));
		}
	});

	it("goes into the next protocol of the type that can be edited", async () => {
		const today = Temporal.Now.plainDateISO("UTC");
		const past = protocol(
			"c-0",
			today.subtract({ days: 3 }).toString(),
			"club",
		);
		write(past, "## Past");
		await expect(
			exported(SYSTEM, (todos) => todos.create({ typeId: "club", text: "A" })),
		).rejects.toMatchObject(aborts("error_no_protocol"));
		const out = protocol(
			"c-1",
			today.add({ days: 2 }).toString(),
			"club",
			"published",
		);
		write(out, "## Out");
		const second = protocol("c-3", today.add({ days: 9 }).toString(), "club");
		write(second, "## Later");
		const next = protocol("c-2", today.add({ days: 5 }).toString(), "club");
		// Only internal items: then the last of them.
		write(next, "## Next {internal}");
		expect(
			(
				await exported(SYSTEM, (todos) =>
					todos.create({ typeId: "club", text: "A" }),
				)
			).protocolId,
		).toBe("c-2");
		// A protocol without any agenda item has no place for it.
		write(next, "Only text.");
		await expect(
			exported(SYSTEM, (todos) => todos.create({ typeId: "club", text: "A" })),
		).rejects.toMatchObject(aborts("error_agenda_item"));
	});

	it("is refused without a text, for a handle that names nobody and for somebody without the right to edit", async () => {
		const target = protocol("n-3", "2099-08-03");
		write(target, "## One");
		const create = (actor: ActorRef, input: object) =>
			exported(actor, (todos) =>
				todos.create({ protocolId: target.id, text: "A", ...input }),
			);
		const before = host.itemAppends.length;
		await expect(create(SYSTEM, { text: " \n" })).rejects.toMatchObject(
			aborts("error_no_text"),
		);
		await expect(
			create(SYSTEM, { assignees: ["nobody"] }),
		).rejects.toMatchObject(aborts("error_unknown_assignee"));
		await expect(create(READER, {})).rejects.toThrow();
		expect(host.itemAppends).toHaveLength(before);
	});
});

describe("a reminder another plugin keeps back", () => {
	it("is asked about for each person, and is not sent", async () => {
		const { id, protocol: origin } = await raised(
			'- [ ] Quiet {#{id} assignees=anna,ben remind="2099-07-02 10:00"}',
		);
		const job = host.enqueued.find(
			(entry) => entry.key === `${origin.id}:${id}`,
		)!;
		refuse = message;
		await host.runJob(TODOS, "remind", job.payload);
		expect(mails).toEqual([]);
		expect(reminders.map(({ todoId, kind }) => [todoId, kind])).toEqual([
			[id, "one-off"],
			[id, "one-off"],
		]);
		expect(new Set(reminders.map(({ personId }) => personId)).size).toBe(2);
	});
});
