/*
 * The read paths of the todos plugin: the lists, "My todos", a todo's page and history, a protocol's sidebar, a
 * `todos` block on screen and in a PDF, the lint and the carry-over. A reader without internal access never sees a
 * marker of an internal scope. Each internal scope here carries one, so a leak on any path shows.
 *
 * Reminder mails and deadline events are deliberately not filtered by access (an accepted risk, stated in the user
 * docs); the last test records that.
 */
import {
	AccessDenied,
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
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { indexableTree } from "../../src/lib/server/indexer/project.ts";
import { agendaOf } from "#lib/syntax/agenda.ts";
import { parse } from "../../src/lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../src/lib/syntax/registry.ts";
import en from "../../src/plugins/builtin/todos/messages/en.json" with { type: "json" };
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { TodosExports } from "../../src/plugins/builtin/todos/types.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { issueIds } from "../helpers/issued-ids.ts";
import { TODO_SEQUENCE } from "../../src/plugins/builtin/todos/schema.ts";
import { issueId } from "../../src/plugins/builtin/todos/service.ts";
import { INTERNAL_MARKERS, PUBLIC_MARKER } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/todos/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const TODOS = "builtin:todos" as PluginId;
/** A signed-in reader of the meeting type without internal read (the testkit grants that to `system` only). */
const READER = { kind: "user", id: "u-reader" } as const;
const SYSTEM = { kind: "system" } as const;

const SOURCE = [
	"## Welcome",
	"",
	"- [ ] Mend the fence {#T-1 tags=garden}",
	`- [ ] ${PUBLIC_MARKER} {#T-4}`,
	`- [ ] ${INTERNAL_MARKERS.taskLine} {internal #T-2}`,
	"",
	'## Salary review {internal title="Personnel matter"}',
	"",
	`- [ ] ${INTERNAL_MARKERS.heading} {#T-3}`,
].join("\n");
/** The next protocol carries the public todo on inside an internal item, with new internal text. */
const NEXT = [
	"## Follow-up {internal}",
	"",
	`- [ ] ${INTERNAL_MARKERS.listItem} {#T-1}`,
].join("\n");

const database = await useTestDatabase();
const protocols: TestProtocol[] = [];
let host: TestHost;
/** The syntax with the plugin's blocks; its manifest is loaded in `beforeAll`, after the messages are replaced. */
let registry: ReturnType<typeof createSyntaxRegistry>;

function protocol(id: string, date: string, source: string): void {
	const tree = parse(source, registry.parseOptions);
	protocols.push({
		id,
		slug: id,
		title: id,
		typeId: "board",
		date,
		status: "published",
		draftedAt: `${date}T13:00:00Z`,
		publicText: "",
		internalText: source,
		tree: indexableTree(tree, registry) as SyntaxRoot,
		agenda: agendaOf(tree).map(({ position, anchor, title, internal }) => ({
			position,
			anchor,
			title,
			internal,
		})),
	});
}

async function call(
	name: string,
	input: Record<string, unknown>,
	actor: typeof READER | typeof SYSTEM = READER,
): Promise<string> {
	const action = host.action(TODOS, name)!;
	const answer = await host.db(TODOS).transaction(async (tx) =>
		action.def.handler(input as never, {
			db: tx,
			actor: actor as never,
		}),
	);
	return JSON.stringify(answer);
}

/** Every marker of an internal scope that `text` shows. */
const leaked = (text: string): string[] =>
	Object.values(INTERNAL_MARKERS).filter((marker) => text.includes(marker));

beforeAll(async () => {
	const manifest = (await import("../../src/plugins/builtin/todos/manifest.ts"))
		.default;
	const server = (await import("../../src/plugins/builtin/todos/server.ts"))
		.default;
	registry = createSyntaxRegistry(
		syntaxContributions(manifest).map((contribution) => ({
			pluginId: TODOS,
			contribution,
		})),
	);
	protocol("p-1", "2026-03-02", SOURCE);
	protocol("p-2", "2026-04-01", NEXT);
	protocol("p-3", "2026-05-01", "## Item");
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(
					new URL("../../src/plugins/builtin/todos/drizzle", import.meta.url),
				),
			},
		],
		database: databaseFromEnv(database.env),
		protocols,
		types: [
			{ id: "board", name: "Board", shortName: "BM", anonymousRead: true },
		],
		users: [
			{
				id: "u-reader",
				name: "Reader",
				email: "reader@example.org",
				locale: "en",
				username: "reader",
			},
		],
	});
	// The fixture's typed IDs refer to items the plugin has issued; the compile gives them out in a real protocol.
	await issueIds({
		admin: host.admin,
		sequence: TODO_SEQUENCE,
		ids: ["T-1", "T-2", "T-3", "T-4"],
		issue: () => host.db(TODOS).transaction((tx) => issueId(tx, "p-1")),
	});
	for (const protocolId of ["p-1", "p-2"]) {
		await host
			.db(TODOS)
			.transaction((tx) =>
				host.hooks.run(
					"protocol.compiled" as never,
					{ protocolId, typeId: "board" } as never,
					{ tx },
				),
			);
		await host.deliverEvents();
	}
});
afterAll(() => host.close());

describe("todos keep internal text from a reader without internal access", () => {
	it("projects the fixture, so the test can tell a leak from an empty answer", async () => {
		const all = await call("list", { scope: "all" }, SYSTEM);
		expect(leaked(all)).toHaveLength(3);
	});

	it.each([
		["list", { scope: "all" }],
		["list", { scope: "mine" }],
		["get", { id: "T-1" }],
		["get", { id: "T-2" }],
		["get", { id: "T-3" }],
		["ofProtocol", { protocolId: "p-1" }],
		["ofProtocol", { protocolId: "p-2" }],
		["query", { protocolId: "p-3", attributes: {} }],
	])("%s %o", async (name, input) => {
		expect(leaked(await call(name, input))).toEqual([]);
	});

	it("refuses to look for todos to carry over, which compares with the internal text", async () => {
		await expect(call("carryOptions", { protocolId: "p-3" })).rejects.toThrow(
			AccessDenied,
		);
	});

	it("hides a todo as a whole once its latest occurrence is internal", async () => {
		expect(await call("get", { id: "T-4" })).toContain(PUBLIC_MARKER);
		for (const id of ["T-1", "T-2", "T-3"]) {
			expect(await call("get", { id })).toBe(
				'{"places":[],"changes":[],"people":false}',
			);
		}
	});

	it("gives the lint no internal text", async () => {
		const found = await host.hooks.run(
			"lint.occurrences" as never,
			{ protocolId: "p-3", typeId: "board", actor: READER } as never,
		);
		expect(JSON.stringify(found)).toContain(PUBLIC_MARKER);
		expect(leaked(JSON.stringify(found))).toEqual([]);
	});

	it("shows no internal text in a todos block, to a signed-in reader or on the public page", async () => {
		const [view] = host.surfaces(TODOS).views;
		const load = async (reader: ActorRef) =>
			JSON.stringify(
				await view!.load(
					{
						protocolId: "p-3",
						version: "public",
						blocks: [{ attributes: {}, body: "" }],
					},
					reader,
				),
			);
		expect(leaked(await load(SYSTEM))).toHaveLength(3);
		for (const reader of [READER, { kind: "anonymous" } as const]) {
			const shown = await load(reader);
			expect(shown).toContain(PUBLIC_MARKER);
			expect(leaked(shown)).toEqual([]);
		}
	});

	it("puts no internal text into the public PDF of another meeting type", async () => {
		const html = await host.db(TODOS).transaction((tx) =>
			host.hooks.run(
				"export.pdf.block" as never,
				{
					protocolId: "p-3",
					typeId: "board",
					block: "todos",
					attributes: {},
					body: "",
					version: "public",
				} as never,
				{ tx, inner: async () => "" },
			),
		);
		expect(String(html)).toContain(PUBLIC_MARKER);
		expect(leaked(String(html))).toEqual([]);
	});

	it("keeps what was changed while the todo was internal, and its exports show no more", async () => {
		const { changeTodo } =
			await import("../../src/plugins/builtin/todos/service.ts");
		const marker = "INTERNAL_CHANGE";
		const change = (todoId: string, waiting: string) =>
			changeTodo(
				host.db(TODOS),
				{
					todoId,
					values: { status: "waiting", waiting, tags: [waiting] },
					by: { userId: "u-reader" },
					at: Temporal.Now.instant().toString({
						smallestUnit: "millisecond",
					}),
				},
				async () => {},
			);
		// T-2 is internal now; T-4 is public, and the later protocol makes T-2 public again.
		await change("T-2", marker);
		await change("T-4", "PUBLIC_CHANGE");
		protocol("p-9", "2026-06-01", "- [ ] Public again {#T-2}");
		await host
			.db(TODOS)
			.transaction((tx) =>
				host.hooks.run(
					"protocol.compiled" as never,
					{ protocolId: "p-9", typeId: "board" } as never,
					{ tx },
				),
			);
		await host.deliverEvents();
		const api = host.exportsOf(TODOS) as TodosExports;
		const answers = async (actor: typeof READER | typeof SYSTEM) => [
			await call("get", { id: "T-2" }, actor),
			await call("list", { scope: "all" }, actor),
			await call("query", { protocolId: "p-3", attributes: {} }, actor),
			JSON.stringify(await host.as(actor, () => api.get("T-2"))),
			JSON.stringify(await host.as(actor, () => api.list())),
		];
		expect((await answers(SYSTEM)).join("")).toContain(marker);
		const shown = await answers(READER);
		expect(shown[0]).toContain("Public again");
		expect(shown.join("")).toContain("PUBLIC_CHANGE");
		for (const answer of shown) {
			expect(answer).not.toContain(marker);
			expect(leaked(answer)).toEqual([]);
		}
		expect(await host.as({ kind: "anonymous" }, () => api.list())).toEqual([]);
	});
});
